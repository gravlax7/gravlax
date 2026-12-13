import { describe, expect, it } from 'vitest'
import {
  SPECTRAL_PLACEHOLDER,
  SOURCE_TORRENT_PLACEHOLDER,
  generateReleaseDescription,
  generateSourceLinks,
  makeSpectralBbcode,
  substituteSourceTorrentUrl,
  substituteSpectralBbcode,
  wrapTranscodeLossyComment
} from '../descriptions'

describe('generateReleaseDescription', () => {
  it('includes spectrals placeholder, bit depth, sample rate, and footer', () => {
    const desc = generateReleaseDescription({
      bitDepth: 16,
      sampleRate: 44100,
      sourceUrl: 'https://www.discogs.com/release/1',
      metadataUrls: ['https://musicbrainz.org/release/abc', 'https://www.discogs.com/release/1'],
      version: '0.1.0'
    })
    expect(desc.startsWith(SPECTRAL_PLACEHOLDER)).toBe(true)
    expect(desc).toContain('[b]16 bit [color=#2E86C1]44.1[/color] kHz[/b]')
    expect(desc).toContain('[b]More info:[/b] [url=https://www.discogs.com/release/1]Discogs[/url]')
    expect(desc).toContain('[b]More info:[/b] [url=https://musicbrainz.org/release/abc]MusicBrainz[/url]')
    expect(desc).toContain('[hr]Uploaded with [b]gravlax[/b] v0.1.0')
  })

  it('adds only a short lossy notice when flagged', () => {
    const desc = generateReleaseDescription({
      lossyMaster: true,
      version: '0.1.0'
    })
    expect(desc).toContain('[u]Lossy Notes:[/u]')
    expect(desc).toContain('Reported as lossy master.')
    expect(desc).toContain('[hr]Uploaded with [b]gravlax[/b] v0.1.0')
  })

  it('says lossy WEB in the lossy notice for WEB releases', () => {
    const desc = generateReleaseDescription({
      lossyMaster: true,
      sourceMedia: 'WEB',
      version: '0.1.0'
    })
    expect(desc).toContain('[u]Lossy Notes:[/u]')
    expect(desc).toContain('Reported as lossy WEB.')
    expect(desc).not.toContain('Reported as lossy master.')
  })

  it('labels mixed audio without claiming a bit depth and rate pair no track has', () => {
    const desc = generateReleaseDescription({
      bitDepth: 24,
      sampleRate: 96000,
      hybrid: true,
      tracks: [
        { title: 'First', durationSeconds: 60, bitDepth: 16, sampleRate: 96000 },
        { title: 'Second', durationSeconds: 90, bitDepth: 24, sampleRate: 44100 }
      ],
      version: '0.1.0'
    })
    expect(desc).toContain('[b]Mixed audio properties[/b]')
    expect(desc).not.toContain('[b]24 bit [color=#2E86C1]96.0[/color] kHz[/b]')
    expect(desc).toContain('First [i](1:00)[/i] [16 bit / 96.0 kHz]')
    expect(desc).toContain('Second [i](1:30)[/i] [24 bit / 44.1 kHz]')
  })

  it('renders custom release templates with edition tags', () => {
    const desc = generateReleaseDescription(
      {
        bitDepth: 24,
        sampleRate: 48000,
        year: '2022-04-01',
        editionTitle: 'Deluxe',
        label: 'Northlight',
        catNo: 'NL-1',
        comment: '24-bit WEB',
        version: '0.7.3'
      },
      '{{ spectrals }}\n{{ year }} | {{ edition_title }} | {{ label }} | {{ catalog }} | {{ comment }}'
    )
    expect(desc).toBe(
      `${SPECTRAL_PLACEHOLDER}2022 | Deluxe | Northlight | NL-1 | 24-bit WEB\n[hr]Uploaded with [b]gravlax[/b] v0.7.3`
    )
  })
})

describe('generateSourceLinks', () => {
  it('excludes the source URL', () => {
    expect(
      generateSourceLinks(
        ['https://www.discogs.com/release/1', 'https://musicbrainz.org/release/abc'],
        'https://www.discogs.com/release/1'
      )
    ).toBe('[url=https://musicbrainz.org/release/abc]MusicBrainz[/url]')
  })
})

describe('makeSpectralBbcode', () => {
  it('renders a full and zoomed image per track', () => {
    expect(
      makeSpectralBbcode([
        { filename: '01 One.flac', fullUrl: 'https://i/1f.png', zoomUrl: 'https://i/1z.png' },
        { filename: '02 Two.flac', fullUrl: 'https://i/2f.png', zoomUrl: 'https://i/2z.png' }
      ])
    ).toBe(
      '[hide=Spectrals]' +
        '[b]01 One.flac Full[/b]\n[img=https://i/1f.png]\n[hide=Zoomed][img=https://i/1z.png][/hide]\n\n' +
        '[b]02 Two.flac Full[/b]\n[img=https://i/2f.png]\n[hide=Zoomed][img=https://i/2z.png][/hide]\n\n' +
        '[/hide]\n'
    )
  })

  it('replaces brackets in filenames so the hide tag survives', () => {
    const bbcode = makeSpectralBbcode([
      { filename: '01 [Bonus].flac', fullUrl: 'https://i/f.png', zoomUrl: 'https://i/z.png' }
    ])
    expect(bbcode).toContain('[b]01 _Bonus_.flac Full[/b]')
  })

  it('returns nothing for an empty selection', () => {
    expect(makeSpectralBbcode([])).toBe('')
  })
})

describe('substituteSpectralBbcode', () => {
  const bbcode = '[hide=Spectrals][b]x[/b][/hide]\n'

  it('replaces the placeholder', () => {
    const desc = `${SPECTRAL_PLACEHOLDER}[b]16 bit [color=#2E86C1]44.1[/color] kHz[/b]\n`
    expect(substituteSpectralBbcode(desc, bbcode)).toBe(
      `${bbcode}[b]16 bit [color=#2E86C1]44.1[/color] kHz[/b]\n`
    )
  })

  it('removes the placeholder when nothing was hosted', () => {
    const desc = `${SPECTRAL_PLACEHOLDER}[b]16 bit [color=#2E86C1]44.1[/color] kHz[/b]\n`
    expect(substituteSpectralBbcode(desc, '')).toBe('[b]16 bit [color=#2E86C1]44.1[/color] kHz[/b]\n')
  })

  it('leaves a description the user stripped the placeholder from alone', () => {
    const desc = '[b]16 bit [color=#2E86C1]44.1[/color] kHz[/b]\n'
    expect(substituteSpectralBbcode(desc, bbcode)).toBe(desc)
  })

  it('is what generateReleaseDescription emits', () => {
    const desc = generateReleaseDescription({
      bitDepth: 16,
      sampleRate: 44100,
      version: '0.1.0'
    })
    expect(substituteSpectralBbcode(desc, bbcode).startsWith(bbcode)).toBe(true)
  })

  it('keeps literal $ sequences in track filenames and replaces repeated placeholders', () => {
    const tricky = "[hide=Spectrals][b]01 $$ & $& $'.flac Full[/b][/hide]\n"
    const twice = `${SPECTRAL_PLACEHOLDER}Body\n${SPECTRAL_PLACEHOLDER}End`
    expect(substituteSpectralBbcode(twice, tricky)).toBe(`${tricky}Body\n${tricky}End`)
  })
})

describe('substituteSourceTorrentUrl', () => {
  const desc = `[b]Source:[/b] ${SOURCE_TORRENT_PLACEHOLDER}\n[b]Transcode process:[/b] [code]x[/code]\n`

  it('replaces the placeholder', () => {
    expect(substituteSourceTorrentUrl(desc, 'https://red/torrents.php?torrentid=7')).toBe(
      '[b]Source:[/b] https://red/torrents.php?torrentid=7\n[b]Transcode process:[/b] [code]x[/code]\n'
    )
  })

  it('removes the placeholder when nothing was hosted', () => {
    expect(substituteSourceTorrentUrl(desc, '')).toBe(
      '[b]Source:[/b] \n[b]Transcode process:[/b] [code]x[/code]\n'
    )
  })

  it('leaves a description the user stripped the placeholder from alone', () => {
    const edited = '[b]Source:[/b] https://example/manual\n'
    expect(substituteSourceTorrentUrl(edited, 'https://red/torrents.php?torrentid=7')).toBe(edited)
  })

  it('keeps literal $ sequences and replaces repeated placeholders', () => {
    const url = "https://red/torrents.php?torrentid=7&q=$$$&'"
    const twice = `First: ${SOURCE_TORRENT_PLACEHOLDER}\nSecond: ${SOURCE_TORRENT_PLACEHOLDER}`
    expect(substituteSourceTorrentUrl(twice, url)).toBe(`First: ${url}\nSecond: ${url}`)
  })
})

describe('wrapTranscodeLossyComment', () => {
  it('folds the original comment away behind the source link', () => {
    expect(wrapTranscodeLossyComment('https://red/torrents.php?id=1', 'Soft clipped')).toBe(
      'Transcode of https://red/torrents.php?id=1\n' +
        '[hide=Lossy comment of original torrent]Soft clipped[/hide]\n'
    )
  })

  it('drops the hide block when there is no comment', () => {
    expect(wrapTranscodeLossyComment('https://red/torrents.php?id=1', '  ')).toBe(
      'Transcode of https://red/torrents.php?id=1\n'
    )
  })
})
