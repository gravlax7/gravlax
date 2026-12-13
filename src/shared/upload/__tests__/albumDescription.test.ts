import { describe, expect, it } from 'vitest'
import {
  ALBUM_TEMPLATE_FIELDS,
  DEFAULT_ALBUM_TEMPLATE,
  DESCRIPTION_SAMPLES,
  albumDescMetadataFromRelease,
  albumTemplateErrors,
  buildAlbumDescriptionContext,
  buildAlbumTemplateAiPrompt,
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

  it('prefers the original year over the edition year and carries albumArtist', () => {
    expect(albumDescMetadataFromRelease({ year: '2015', groupYear: '1971' }).year).toBe('1971')
    expect(albumDescMetadataFromRelease({ year: '2015' }).year).toBe('2015')
    expect(albumDescMetadataFromRelease({ albumArtist: 'Various Artists' }).albumArtist).toBe('Various Artists')
  })

  it('exposes track_artist and track_artist_bbcode per track without collapsing four artists', () => {
    const ctx = buildAlbumDescriptionContext(
      [
        { title: 'One', artists: [{ name: 'Alpha', role: 'main' }], durationSeconds: 60 },
        {
          title: 'Two',
          artists: [
            { name: 'Café', role: 'main' },
            { name: ' CAFÉ ', role: 'MAIN' },
            { name: 'Beta', role: 'main' },
            { name: 'Guest', role: 'guest' },
            { name: 'Producer', role: 'producer' },
            { name: 'Composer', role: 'composer' }
          ],
          durationSeconds: 60
        },
        {
          title: 'Four',
          artists: ['A', 'B', 'C', 'D'].map((name) => ({ name, role: 'main' })),
          durationSeconds: 60
        },
        {
          title: 'Literal VA',
          artists: [{ name: 'Various Artists', role: 'main' }],
          durationSeconds: 60
        },
        {
          title: 'Guest Only',
          artists: [{ name: 'Guest', role: 'guest' }],
          durationSeconds: 60
        }
      ],
      { artists: [{ name: 'Various Artists', role: 'main' }], title: 'Comp' }
    )
    const tracks = ctx.tracks as Array<Record<string, string>>
    expect(tracks[0]).toMatchObject({ track_artist: 'Alpha', track_artist_bbcode: '[artist]Alpha[/artist]' })
    expect(tracks[1]).toMatchObject({
      track_artist: 'Café, Beta',
      track_artist_bbcode: '[artist]Café[/artist] & [artist]Beta[/artist]'
    })
    expect(tracks[2]).toMatchObject({
      track_artist: 'A, B, C, D',
      track_artist_bbcode: '[artist]A[/artist] & [artist]B[/artist] & [artist]C[/artist] & [artist]D[/artist]'
    })
    expect(tracks[3]).toMatchObject({
      track_artist: 'Various Artists',
      track_artist_bbcode: 'Various Artists'
    })
    expect(tracks[4]).toMatchObject({ track_artist: '', track_artist_bbcode: '' })
  })

  it('sets various_artists when the release is Various Artists', () => {
    const artist = (name: string) => ({ name, role: 'main' })
    const singleTrack = [{ title: 'T1', artists: [artist('A')], durationSeconds: 60 }]

    expect(
      buildAlbumDescriptionContext(singleTrack, {
        artists: [artist('A'), artist('B'), artist('C'), artist('D')]
      }).various_artists
    ).toBe('yes')
    expect(
      buildAlbumDescriptionContext(singleTrack, {
        artists: [artist('A')],
        albumArtist: 'Various Artists'
      }).various_artists
    ).toBe('yes')
    expect(
      buildAlbumDescriptionContext(singleTrack, {
        artists: [artist('Various Artists')]
      }).various_artists
    ).toBe('yes')
    expect(
      buildAlbumDescriptionContext(
        [
          { title: 'T1', artists: [artist('A')], durationSeconds: 60 },
          { title: 'T2', artists: [artist('B')], durationSeconds: 60 }
        ],
        { artists: [] }
      ).various_artists
    ).toBe('yes')

    expect(buildAlbumDescriptionContext(singleTrack, { artists: [artist('A')] }).various_artists).toBe('')
    expect(
      buildAlbumDescriptionContext(
        [
          { title: 'T1', artists: [artist('A')], durationSeconds: 60 },
          { title: 'T2', artists: [artist('B')], durationSeconds: 60 }
        ],
        { artists: [artist('A'), artist('B')] }
      ).various_artists
    ).toBe('')
    expect(
      buildAlbumDescriptionContext(
        [
          { title: 'T1', artists: [artist('A')], durationSeconds: 60 },
          { title: 'T2', artists: [artist('A')], durationSeconds: 60 }
        ],
        { artists: [] }
      ).various_artists
    ).toBe('')
  })

  it('shows track artists on Various Artists releases in the default template and tracklist', () => {
    const va = DESCRIPTION_SAMPLES.find((s) => s.id === 'va')!
    const lp = DESCRIPTION_SAMPLES.find((s) => s.id === 'lp')!
    const discs = DESCRIPTION_SAMPLES.find((s) => s.id === 'discs')!

    const vaDesc = generateAlbumDescription(DEFAULT_ALBUM_TEMPLATE, va.tracks, va.metadata)
    const vaTracklist = String(buildAlbumDescriptionContext(va.tracks, va.metadata).tracklist)
    for (const rendered of [vaDesc, vaTracklist]) {
      expect(rendered).toContain('[b]01.[/b] [artist]Kiko Arden[/artist] – Afterhours [i](5:12)[/i]')
      expect(rendered).toContain('[b]02.[/b] [artist]Delphine Sato[/artist] – Neon Rain [Dub] [i](6:41)[/i]')
    }

    const lpDesc = generateAlbumDescription(DEFAULT_ALBUM_TEMPLATE, lp.tracks, lp.metadata)
    expect(lpDesc).toContain('[b]01.[/b] First Light [i](3:34)[/i]')
    expect(lpDesc).not.toContain('[b]01.[/b] [artist]Marlo Venn[/artist]')

    const discsDesc = generateAlbumDescription(DEFAULT_ALBUM_TEMPLATE, discs.tracks, discs.metadata)
    expect(discsDesc).toContain('[b]01.[/b] Opening [i](4:05)[/i]')
    expect(discsDesc).not.toContain('[b]01.[/b] [artist]Halden Quartet[/artist]')

    const split = generateAlbumDescription(
      DEFAULT_ALBUM_TEMPLATE,
      [
        { trackNumber: '1', title: 'A', artists: [{ name: 'Alpha', role: 'main' }], durationSeconds: 60 },
        { trackNumber: '2', title: 'B', artists: [{ name: 'Beta', role: 'main' }], durationSeconds: 60 }
      ],
      {
        artists: [{ name: 'Alpha', role: 'main' }, { name: 'Beta', role: 'main' }],
        title: 'Split'
      }
    )
    expect(split).toContain('[b]01.[/b] A [i](1:00)[/i]')
    expect(split).not.toContain('[artist]Alpha[/artist] – A')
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

  it('validates custom templates using track_artist and various_artists', () => {
    const conditional =
      '{{ artist }} - {{ album }}\n{% for track in tracks %}{{ number }}. {% if various_artists %}{{ track_artist }} – {% endif %}{{ title }}\n{% endfor %}'
    const ok = checkAlbumTemplate(conditional, DESCRIPTION_SAMPLES)
    expect(ok.problems).toEqual([])
    for (const sample of ok.samples) expect(sample.problems).toEqual([])

    const unguarded =
      '{{ artist }} - {{ album }}\n{% for track in tracks %}{{ number }}. {{ track_artist }} – {{ title }}\n{% endfor %}'
    const res = checkAlbumTemplate(unguarded, DESCRIPTION_SAMPLES)
    expect(res.samples.find((s) => s.id === 'bare')!.problems.map((p) => p.message)).toContain(
      '{{ track_artist }} is empty here. Wrap it in {% if track_artist %} … {% endif %}.'
    )
    expect(res.samples.find((s) => s.id === 'guests')!.problems.map((p) => p.message)).toContain(
      '{{ track_artist }} is empty here. Wrap it in {% if track_artist %} … {% endif %}.'
    )

    const outsideLoop = checkAlbumTemplate('{{ track_artist }}\n{{ artist }} - {{ album }}\n{{ tracklist }}', DESCRIPTION_SAMPLES)
    expect(outsideLoop.problems.map((p) => p.message)).toEqual([
      '"track_artist" only exists inside a {% for %} loop.'
    ])
  })
})

describe('buildAlbumTemplateAiPrompt', () => {
  it('lists every template field, documents syntax rules, and embeds the current template', () => {
    const prompt = buildAlbumTemplateAiPrompt('{{ artist }} - {{ album }}\n{{ tracklist }}\n')
    for (const field of ALBUM_TEMPLATE_FIELDS) {
      expect(prompt).toContain(`- ${field.name}: `)
    }
    expect(prompt).toContain('{{ artist }} - {{ album }}\n{{ tracklist }}')
    expect(prompt).toContain('{% if a and b %}')
    expect(prompt).toContain('filters (|)')
    expect(prompt).toContain('at least 10 characters')
    expect(prompt).toMatch(/What I want to change:\s*$/)
  })

  it('falls back to (empty) when the template is blank', () => {
    expect(buildAlbumTemplateAiPrompt('   \n  ')).toContain('```\n(empty)\n```')
  })
})
