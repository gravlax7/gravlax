import { describe, expect, it } from 'vitest'
import {
  DEFAULT_ALBUM_TEMPLATE,
  DESCRIPTION_SAMPLES,
  albumDescMetadataFromRelease,
  albumTemplateErrors,
  buildAlbumDescriptionContext,
  checkAlbumTemplate,
  formatDuration,
  generateAlbumDescription,
  isMultiDisc,
  providerLabelForUrl
} from '../albumDescription'

const BBCODE_STANDARD =
  '[b]{{ artist }}[/b] - [b]{{ album }}[/b]{% if year %} ({{ year }}){% endif %}\n\n' +
  '{% if label %}[b]Label:[/b] {{ label }}{% if catalog %} — {{ catalog }}{% endif %}\n{% endif %}' +
  '{% if formats %}[b]Format:[/b] {{ formats }}\n{% endif %}{% if genres %}[b]Genre:[/b] {{ genres }}\n{% endif %}' +
  '\n[b]Tracklist:[/b]\n{{ tracklist }}{% if source_url %}\nMore info: [url={{ source_url }}]{{ source }}[/url]{% endif %}'

describe('description helpers', () => {
  it('formats durations', () => {
    expect(formatDuration(65)).toBe('1:05')
    expect(formatDuration(0)).toBe('0:00')
  })

  it('detects multi-disc releases', () => {
    expect(isMultiDisc([{ discNumber: '1', trackNumber: '1', durationSeconds: 1 }])).toBe(false)
    expect(isMultiDisc([{ discNumber: '2', trackNumber: '1', durationSeconds: 1 }])).toBe(true)
  })

  it('treats "n of total" disc tags on a single disc as single-disc', () => {
    // "1/1" and a zero-padded "01" both mean disc one; only a disc above 1 counts.
    expect(isMultiDisc([{ discNumber: '1/1', trackNumber: '1', durationSeconds: 1 }])).toBe(false)
    expect(isMultiDisc([{ discNumber: '01', trackNumber: '1', durationSeconds: 1 }])).toBe(false)
    expect(isMultiDisc([{ discNumber: '02', trackNumber: '1', durationSeconds: 1 }])).toBe(true)
  })

  it('labels known provider URLs', () => {
    expect(providerLabelForUrl('https://www.discogs.com/release/1')).toBe('Discogs')
    expect(providerLabelForUrl('https://example.com/x')).toBe('example.com')
  })
})

describe('generateAlbumDescription', () => {
  it.each([DEFAULT_ALBUM_TEMPLATE, BBCODE_STANDARD])('applies the four-artist cutoff', (template) => {
    const artists = ['Alpha', 'Beta', 'Gamma', 'Delta'].map((name) => ({ name, role: 'main' }))
    const original = structuredClone(artists)
    const belowCutoff = generateAlbumDescription(template, [], { artists: artists.slice(0, 3), title: 'Compilation' })
    for (const artist of artists.slice(0, 3)) expect(belowCutoff).toContain(artist.name)
    expect(belowCutoff).not.toContain('Various Artists')

    const atCutoff = generateAlbumDescription(template, [], { artists, title: 'Compilation' })
    expect(atCutoff).toContain('Various Artists')
    expect(atCutoff).not.toContain('[artist]Various Artists[/artist]')
    for (const artist of artists) expect(atCutoff).not.toContain(artist.name)
    expect(artists).toEqual(original)
  })

  it('counts distinct non-empty main names and keeps guest credits in the tracklist', () => {
    const artists = [
      { name: 'Café', role: 'main' },
      { name: ' CAFÉ ', role: 'MAIN' },
      { name: 'Beta', role: 'main' },
      { name: 'Gamma', role: 'main' },
      { name: ' ', role: 'main' },
      { name: 'Guest', role: 'guest' },
      { name: 'Producer', role: 'producer' }
    ]
    const tracks = [{ title: 'Song', artists, durationSeconds: 60 }]
    const belowCutoff = buildAlbumDescriptionContext(tracks, { artists })
    expect(belowCutoff.artist).toBe('Café, Beta, Gamma')
    expect(belowCutoff.artist_bbcode).toBe('[artist]Café[/artist] & [artist]Beta[/artist] & [artist]Gamma[/artist]')

    const atCutoff = buildAlbumDescriptionContext(tracks, {
      artists: [...artists, { name: 'Delta', role: 'main' }]
    })
    expect(atCutoff.artist).toBe('Various Artists')
    expect(atCutoff.artist_bbcode).toBe('Various Artists')
    expect(atCutoff.tracklist).toContain('Song (feat. [artist]Guest[/artist])')
  })

  it('only lists main artists in the album heading', () => {
    const artists = [
      { name: 'Disiz', role: 'main' },
      { name: 'Eloquence', role: 'guest' },
      { name: 'Bilal', role: 'guest' }
    ]
    const track = { trackNumber: '1', title: 'Le Réveil', artists, durationSeconds: 289 }

    const peachfuzz = generateAlbumDescription(DEFAULT_ALBUM_TEMPLATE, [track], { artists, title: 'Jeu de société' })
    expect(peachfuzz).toContain('[b][artist]Disiz[/artist] – Jeu de société[/b]')
    expect(peachfuzz).not.toContain('[artist]Disiz[/artist] & [artist]Eloquence[/artist]')
    expect(peachfuzz).toContain('Le Réveil (feat. [artist]Eloquence[/artist], [artist]Bilal[/artist])')

    const bbcode = generateAlbumDescription(BBCODE_STANDARD, [track], { artists, title: 'Jeu de société' })
    expect(bbcode).toContain('[b]Disiz[/b] - [b]Jeu de société[/b]')
    expect(bbcode).not.toContain('[b]Disiz, Eloquence, Bilal[/b]')
  })

  it('renders the default template', () => {
    const artists = [{ name: 'Artist', role: 'main' }]
    const desc = generateAlbumDescription(
      DEFAULT_ALBUM_TEMPLATE,
      [
        { trackNumber: '1', title: 'Intro', artists, durationSeconds: 90 },
        { trackNumber: '2', title: 'Outro', artists, durationSeconds: 30 }
      ],
      {
        artists,
        title: 'Demo Album',
        year: '2024-05-17',
        urls: ['https://musicbrainz.org/release/abc'],
        sourceUrl: 'https://musicbrainz.org/release/abc'
      }
    )
    expect(desc).toBe(
      '[size=3][b][artist]Artist[/artist] – Demo Album[/b] (2024)[/size]\n\n[b]Tracklist[/b]\n' +
        '[b]01.[/b] Intro [i](1:30)[/i]\n[b]02.[/b] Outro [i](0:30)[/i]\n' +
        '\n[b]Total length:[/b] 2:00\n' +
        '\nMore info: [url=https://musicbrainz.org/release/abc]MusicBrainz[/url]'
    )
  })

  it('puts a heading over each disc and adds up the length', () => {
    const tracks = [
      { discNumber: '1', trackNumber: '1', title: 'A', durationSeconds: 1800 },
      { discNumber: '1', trackNumber: '2', title: 'B', durationSeconds: 1500 },
      { discNumber: '2/2', trackNumber: '1', title: 'C', durationSeconds: 905 }
    ]
    const metadata = { artists: [{ name: 'Band', role: 'main' }], title: 'Live' }
    expect(generateAlbumDescription(DEFAULT_ALBUM_TEMPLATE, tracks, metadata)).toBe(
      '[size=3][b][artist]Band[/artist] – Live[/b][/size]\n\n[b]Tracklist[/b]\n' +
        '\n[b]Disc 1[/b]\n[b]01.[/b] A [i](30:00)[/i]\n[b]02.[/b] B [i](25:00)[/i]\n' +
        '\n[b]Disc 2[/b]\n[b]01.[/b] C [i](15:05)[/i]\n' +
        '\n[b]Total length:[/b] 1:10:05'
    )
    expect(buildAlbumDescriptionContext(tracks, metadata).tracklist).toBe(
      '[b]Disc 1[/b]\n[b]01.[/b] A [i](30:00)[/i]\n[b]02.[/b] B [i](25:00)[/i]\n' +
        '\n[b]Disc 2[/b]\n[b]01.[/b] C [i](15:05)[/i]'
    )
    expect(buildAlbumDescriptionContext([{ title: 'X', durationSeconds: 0 }], metadata).total_duration).toBe('')
  })

  it('prefers the original year over the edition year', () => {
    expect(albumDescMetadataFromRelease({ year: '2015', groupYear: '1971' }).year).toBe('1971')
    expect(albumDescMetadataFromRelease({ year: '2015' }).year).toBe('2015')
  })

  it('appends guest artists as feat. bbcode on track titles', () => {
    const desc = generateAlbumDescription(
      BBCODE_STANDARD,
      [
        {
          trackNumber: '7',
          title: 'PARACHUTE CHANEL',
          artists: [{ name: 'Alpha Wann', role: 'main' }, { name: 'Sneazzy', role: 'guest' }],
          durationSeconds: 240
        },
        {
          trackNumber: '5',
          title: 'LE TOUR',
          artists: [{ name: 'Alpha Wann', role: 'main' }, { name: "Infinit'", role: 'guest' }],
          durationSeconds: 174
        }
      ],
      {
        artists: [{ name: 'Alpha Wann', role: 'main' }],
        title: 'Album',
        sourceUrl: 'https://www.discogs.com/release/1'
      }
    )
    expect(desc).toContain('[b]07.[/b] PARACHUTE CHANEL (feat. [artist]Sneazzy[/artist]) [i](4:00)[/i]')
    expect(desc).toContain("[b]05.[/b] LE TOUR (feat. [artist]Infinit'[/artist]) [i](2:54)[/i]")
    expect(desc).not.toContain('Alpha Wann -')
    expect(desc).not.toContain('Alpha Wann,')
  })

  it.each([DEFAULT_ALBUM_TEMPLATE, BBCODE_STANDARD])('omits More info when there is no source URL', (template) => {
    const desc = generateAlbumDescription(template, [{ trackNumber: '1', title: 'Intro', durationSeconds: 90 }], {
      artists: [{ name: 'Artist', role: 'main' }],
      title: 'Demo Album'
    })
    expect(desc).not.toContain('More info')
    expect(desc).not.toContain('[url=]')
  })
})

describe('checkAlbumTemplate', () => {
  it('finds no problems with the default template on any sample', () => {
    const check = checkAlbumTemplate(DEFAULT_ALBUM_TEMPLATE, DESCRIPTION_SAMPLES)
    expect(check.problems).toEqual([])
    for (const sample of check.samples) expect(sample.problems).toEqual([])
    expect(albumTemplateErrors(DEFAULT_ALBUM_TEMPLATE)).toEqual([])
  })

  it('requires the album, artist and tracks', () => {
    expect(albumTemplateErrors('{{ artist }} - {{ album }}')).toContain(
      'The tracklist is missing. Add {{ tracklist }} or a {% for track in tracks %} loop.'
    )
    expect(albumTemplateErrors('{{ tracklist }}')).toEqual([
      'The album title is missing. Add {{ album }}.',
      'The album artist is missing. Add {{ artist }} or {{ artist_bbcode }}.'
    ])
  })

  it('warns where an optional field is empty and points at it', () => {
    const template = '{{ artist }} - {{ album }} ({{ label }})\n{{ tracklist }}'
    const bare = checkAlbumTemplate(template, DESCRIPTION_SAMPLES).samples.find((s) => s.id === 'bare')!
    const start = template.indexOf('{{ label }}')
    expect(bare.problems).toContainEqual({
      severity: 'warning',
      message: '{{ label }} is empty here. Wrap it in {% if label %} … {% endif %}.',
      start,
      end: start + '{{ label }}'.length
    })
  })

  it('does not also call an unknown field empty', () => {
    const check = checkAlbumTemplate('{{ albm }}', DESCRIPTION_SAMPLES)
    expect(check.problems.map((p) => p.message)).toEqual(['Unknown field "albm". Did you mean "album"?'])
    expect(check.samples[0]!.problems.some((p) => p.message.includes('is empty'))).toBe(false)
  })

  it('maps BBCode problems in the output back to the template', () => {
    const template = '[hide]{{ artist }} - {{ album }}\n{{ tracklist }}'
    const lp = checkAlbumTemplate(template, DESCRIPTION_SAMPLES).samples[0]!
    expect(lp.problems).toContainEqual({
      severity: 'error',
      message: '[hide] is never closed, so it swallows everything after it.',
      start: 0,
      end: '[hide]'.length
    })
  })

  it('ignores brackets that come from the release data', () => {
    const va = checkAlbumTemplate(DEFAULT_ALBUM_TEMPLATE, DESCRIPTION_SAMPLES).samples.find((s) => s.id === 'va')!
    expect(va.text).toContain('Neon Rain [Dub]')
    expect(va.problems).toEqual([])
  })
})
