import type { Artist, Release } from '@shared/types/upload'
import { albumArtistDisplayNames, artistNameKey, normalizeArtistRole } from '@shared/tags/editor'
import { dateYear } from '@shared/tags/dates'
import { isMultiDisc as discNumbersAreMultiDisc } from './naming'
import {
  parseTemplate,
  renderTemplate,
  type TemplateContext,
  type TemplateFields
} from './templateRender'
import {
  blockingTemplateErrors,
  buildTemplateAiPrompt,
  checkTemplateSamples,
  type SampleCheck,
  type TemplateCheck,
  type TemplateField,
  type TemplateProblem
} from './templateCheck'

export interface TrackDescInput {
  discNumber?: string
  trackNumber?: string
  title?: string
  artists?: Artist[]
  durationSeconds: number
  bitDepth?: number
  sampleRate?: number
}

export interface AlbumDescMetadata {
  artists?: Artist[]
  albumArtist?: string
  title?: string
  year?: string
  label?: string
  catNo?: string
  genres?: string[]
  formats?: string
  comment?: string
  urls?: string[]
  sourceUrl?: string
}

export interface DescriptionSample {
  id: string
  name: string
  tracks: TrackDescInput[]
  metadata: AlbumDescMetadata
}

export const DEFAULT_ALBUM_TEMPLATE = `[size=3][b]{{ artist_bbcode }} – {{ album }}[/b]{% if year %} ({{ year }}){% endif %}[/size]

[b]Tracklist[/b]
{% for track in tracks %}
{% if disc_start %}

[b]Disc {{ disc }}[/b]
{% endif %}
[b]{{ number }}.[/b] {% if various_artists and track_artist_bbcode %}{{ track_artist_bbcode }} – {% endif %}{{ title }}{% if duration %} [i]({{ duration }})[/i]{% endif %}
{% endfor %}
{% if total_duration %}

[b]Total length:[/b] {{ total_duration }}
{% endif %}
{% if source_url %}

More info: [url={{ source_url }}]{{ source }}[/url]
{% endif %}
`

export type AlbumTemplateField = TemplateField

export const ALBUM_TEMPLATE_FIELDS: AlbumTemplateField[] = [
  { name: 'artist', description: 'Main artists, comma separated ("Various Artists" at 4+).' },
  { name: 'artist_bbcode', description: 'Main artists as [artist] links joined by "&".' },
  { name: 'various_artists', description: 'Set on Various Artists releases.' },
  { name: 'album', description: 'Album title.' },
  { name: 'year', description: 'Original release year.' },
  { name: 'label', description: 'Record label.' },
  { name: 'catalog', description: 'Catalog number.' },
  { name: 'genres', description: 'Genres, comma separated.' },
  { name: 'formats', description: 'Source media, such as WEB or CD.' },
  { name: 'comment', description: 'Release comment tag.' },
  { name: 'source_url', description: 'Chosen metadata source URL.' },
  { name: 'source', description: 'Metadata source name, such as Bandcamp.' },
  { name: 'tracklist', description: 'Ready-made tracklist with numbers, durations and discs.' },
  { name: 'total_duration', description: 'Total album length, when every track has one.' },
  { name: 'tracks', description: 'Track list for {% for track in tracks %}.' },
  { name: 'number', description: 'Zero-padded track number (01, 02…).', track: true },
  { name: 'track_artist', description: 'Main track artists, comma separated.', track: true },
  { name: 'track_artist_bbcode', description: 'Main track artists as [artist] links joined by "&".', track: true },
  { name: 'title', description: 'Track title, with guests as feat.', track: true },
  { name: 'duration', description: 'Track length, such as 3:45.', track: true },
  { name: 'disc', description: 'Disc number.', track: true },
  { name: 'disc_start', description: 'Set on the first track of each disc on multi-disc albums.', track: true }
]

export const ALBUM_TEMPLATE_SCHEMA: TemplateFields = {
  names: ALBUM_TEMPLATE_FIELDS.filter((f) => !f.track).map((f) => f.name),
  lists: { tracks: ALBUM_TEMPLATE_FIELDS.filter((f) => f.track).map((f) => f.name) }
}

const KNOWN_PROVIDERS: Array<{ name: string; match: RegExp }> = [
  { name: 'Bandcamp', match: /bandcamp\.com/i },
  { name: 'Beatport', match: /beatport\.com/i },
  { name: 'Deezer', match: /deezer\.com/i },
  { name: 'Discogs', match: /discogs\.com/i },
  { name: 'Junodownload', match: /junodownload\.com/i },
  { name: 'MusicBrainz', match: /musicbrainz\.org/i },
  { name: 'Qobuz', match: /qobuz\.com/i },
  { name: 'Tidal', match: /tidal\.com/i }
]

export function formatDuration(totalSeconds: number): string {
  const seconds = Math.max(0, Math.floor(totalSeconds))
  const mins = Math.floor(seconds / 60)
  const secs = seconds % 60
  return `${mins}:${secs.toString().padStart(2, '0')}`
}

export function padTrackNumber(value: string | undefined): string {
  const trimmed = (value ?? '').trim()
  if (!trimmed) return '00'
  const asInt = Number.parseInt(trimmed, 10)
  if (!Number.isFinite(asInt)) return trimmed.padStart(2, '0')
  return String(asInt).padStart(2, '0')
}

export function isMultiDisc(tracks: TrackDescInput[]): boolean {
  return discNumbersAreMultiDisc(tracks.map((t) => t.discNumber))
}

export function providerLabelForUrl(url: string): string {
  for (const provider of KNOWN_PROVIDERS) {
    if (provider.match.test(url)) return provider.name
  }
  const hostname = url.match(/^https?:\/\/(?:www\.)?([^/]+)/i)
  return hostname?.[1] ?? url
}

function guestArtistNames(artists: Artist[] | undefined): string[] {
  const names: string[] = []
  const seen = new Set<string>()
  for (const artist of artists ?? []) {
    if (normalizeArtistRole(artist.role ?? '') !== 'guest') continue
    const name = (artist.name ?? '').trim()
    if (!name) continue
    const key = name.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    names.push(name)
  }
  return names
}

export function formatTrackTitle(track: TrackDescInput): string {
  const title = (track.title ?? '').trim() || 'Unknown Title'
  const guests = guestArtistNames(track.artists)
  if (guests.length === 0) return title
  const feat = guests.map((name) => `[artist]${name}[/artist]`).join(', ')
  return `${title} (feat. ${feat})`
}

/** "1:02:03" past an hour, "45:07" below. */
function formatLength(totalSeconds: number): string {
  const seconds = Math.floor(totalSeconds)
  if (seconds < 3600) return formatDuration(seconds)
  const mins = Math.floor((seconds % 3600) / 60)
  return `${Math.floor(seconds / 3600)}:${String(mins).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`
}

function trackMainArtistNames(artists: Artist[] | undefined): string[] {
  const names: string[] = []
  const seen = new Set<string>()
  for (const artist of artists ?? []) {
    if (normalizeArtistRole(artist.role ?? '') !== 'main') continue
    const name = (artist.name ?? '').trim()
    const key = artistNameKey(name)
    if (!key || seen.has(key)) continue
    seen.add(key)
    names.push(name)
  }
  return names
}

function formatArtistsBbcode(names: string[]): string {
  return names
    .map((name) => (name.toLowerCase() === 'various artists' ? name : `[artist]${name}[/artist]`))
    .join(' & ')
}

function isVariousArtistsName(name: string): boolean {
  const key = name.trim().replace(/\s+/g, ' ').toLowerCase()
  return key === 'various artists' || key === 'various'
}

function isVariousArtists(
  tracks: TrackDescInput[],
  metadata: AlbumDescMetadata,
  mainArtists: string[]
): boolean {
  if (isVariousArtistsName(metadata.albumArtist ?? '')) return true
  if (mainArtists.some(isVariousArtistsName)) return true
  if (mainArtists.length > 0) return false
  if (tracks.length < 2) return false
  const key = (t: TrackDescInput): string =>
    trackMainArtistNames(t.artists).map(artistNameKey).sort().join('\0')
  const first = key(tracks[0]!)
  return tracks.slice(1).some((t) => key(t) !== first)
}

function buildTrackRows(tracks: TrackDescInput[]): Array<Record<string, string>> {
  const multiDisc = isMultiDisc(tracks)
  let lastDisc = ''
  return tracks.map((track) => {
    const disc = String(Number.parseInt(track.discNumber ?? '', 10) || 1)
    const discStart = multiDisc && disc !== lastDisc ? 'yes' : ''
    lastDisc = disc
    const trackArtists = trackMainArtistNames(track.artists)
    return {
      number: padTrackNumber(track.trackNumber),
      track_artist: trackArtists.join(', '),
      track_artist_bbcode: formatArtistsBbcode(trackArtists),
      title: formatTrackTitle(track),
      duration: track.durationSeconds > 0 ? formatDuration(track.durationSeconds) : '',
      disc,
      disc_start: discStart
    }
  })
}

function buildTracklist(rows: Array<Record<string, string>>, variousArtists: boolean): string {
  return rows
    .map((row, index) => {
      const heading = row.disc_start ? `${index > 0 ? '\n' : ''}[b]Disc ${row.disc}[/b]\n` : ''
      const artistPart = variousArtists && row.track_artist_bbcode ? `${row.track_artist_bbcode} – ` : ''
      const durationPart = row.duration ? ` [i](${row.duration})[/i]` : ''
      return `${heading}[b]${row.number}.[/b] ${artistPart}${row.title}${durationPart}`
    })
    .join('\n')
}

export function buildAlbumDescriptionContext(
  tracks: TrackDescInput[],
  metadata: AlbumDescMetadata
): TemplateContext {
  const rows = buildTrackRows(tracks)
  const mainArtists = albumArtistDisplayNames(metadata.artists ?? []).map((name) => name.trim())
  const variousArtists = isVariousArtists(tracks, metadata, mainArtists)
  const sourceUrl =
    (metadata.sourceUrl ?? '').trim() ||
    (metadata.urls ?? []).map((u) => u.trim()).find(Boolean) ||
    ''
  const year = dateYear(metadata.year)
  const genres = (metadata.genres ?? []).map((g) => g.trim()).filter(Boolean).join(', ')
  return {
    artist: mainArtists.join(', '),
    artist_bbcode: formatArtistsBbcode(mainArtists),
    various_artists: variousArtists ? 'yes' : '',
    album: (metadata.title ?? '').trim(),
    year,
    label: (metadata.label ?? '').trim(),
    catalog: (metadata.catNo ?? '').trim(),
    genres,
    formats: (metadata.formats ?? '').trim(),
    tracks: rows,
    tracklist: buildTracklist(rows, variousArtists),
    total_duration: tracks.length > 0 && tracks.every((t) => t.durationSeconds > 0)
      ? formatLength(tracks.reduce((sum, t) => sum + t.durationSeconds, 0))
      : '',
    source_url: sourceUrl,
    source: sourceUrl ? providerLabelForUrl(sourceUrl) : '',
    comment: (metadata.comment ?? '').trim()
  }
}

export function albumDescMetadataFromRelease(
  release: Release | undefined,
  extras?: { sourceUrl?: string; formats?: string }
): AlbumDescMetadata {
  return {
    artists: release?.artists,
    albumArtist: release?.albumArtist,
    title: release?.title,
    // The album description belongs to the group, so the original year fits best.
    year: release?.groupYear || release?.year,
    label: release?.label,
    catNo: release?.catNo,
    genres: release?.genres,
    formats: extras?.formats,
    comment: release?.comment,
    urls: release?.urls,
    sourceUrl: extras?.sourceUrl
  }
}

export function generateAlbumDescription(
  template: string,
  tracks: TrackDescInput[],
  metadata: AlbumDescMetadata
): string {
  const { nodes } = parseTemplate(template)
  return renderTemplate(nodes, buildAlbumDescriptionContext(tracks, metadata)).text.trimEnd()
}

export type { SampleCheck, TemplateCheck, TemplateProblem }

/** Trackers reject shorter album descriptions. */
const MIN_LENGTH = 10

export function checkAlbumTemplate(template: string, samples: DescriptionSample[]): TemplateCheck {
  return checkTemplateSamples({
    template,
    schema: ALBUM_TEMPLATE_SCHEMA,
    samples,
    buildContext: (sample) => buildAlbumDescriptionContext(sample.tracks, sample.metadata),
    extraProblems: (text, sample) => {
      const problems: TemplateProblem[] = missingInfo(text, sample).map((message) => ({
        severity: 'error',
        message
      }))
      if (text.trim().length < MIN_LENGTH) {
        problems.push({
          severity: 'error',
          message: `The description must be at least ${MIN_LENGTH} characters.`
        })
      }
      return problems
    }
  })
}

/** Blocking problems across the built-in samples, for config validation. */
export function albumTemplateErrors(template: string): string[] {
  return blockingTemplateErrors(checkAlbumTemplate(template, DESCRIPTION_SAMPLES))
}

function missingInfo(text: string, sample: DescriptionSample): string[] {
  const missing: string[] = []
  const album = (sample.metadata.title ?? '').trim()
  if (album && !text.includes(album)) missing.push('The album title is missing. Add {{ album }}.')
  const artists = albumArtistDisplayNames(sample.metadata.artists ?? [])
  if (artists.some((name) => !text.includes(name.trim()))) {
    missing.push('The album artist is missing. Add {{ artist }} or {{ artist_bbcode }}.')
  }
  const titles = sample.tracks.map((t) => (t.title ?? '').trim()).filter(Boolean)
  const absent = titles.filter((title) => !text.includes(title)).length
  if (absent > 0) {
    missing.push(
      absent === titles.length
        ? 'The tracklist is missing. Add {{ tracklist }} or a {% for track in tracks %} loop.'
        : `${absent} of ${titles.length} track titles are missing.`
    )
  }
  return missing
}

const main = (name: string): Artist => ({ name, role: 'main' })
const guest = (name: string): Artist => ({ name, role: 'guest' })
const track = (trackNumber: number, title: string, durationSeconds: number, extra?: Partial<TrackDescInput>): TrackDescInput => ({
  trackNumber: String(trackNumber),
  title,
  durationSeconds,
  ...extra
})

/** Made-up releases chosen to hit the cases templates tend to get wrong. */
export const DESCRIPTION_SAMPLES: DescriptionSample[] = [
  {
    id: 'lp',
    name: 'Solo artist',
    metadata: {
      artists: [main('Marlo Venn')],
      title: 'Quiet Harbour',
      year: '2021-03-12',
      label: 'Northlight Records',
      catNo: 'NLR-042',
      genres: ['Ambient', 'Electronic'],
      formats: 'WEB',
      sourceUrl: 'https://marlovenn.bandcamp.com/album/quiet-harbour'
    },
    tracks: [
      track(1, 'First Light', 214, { artists: [main('Marlo Venn')] }),
      track(2, 'Low Tide', 287, { artists: [main('Marlo Venn')] }),
      track(3, 'Salt & Glass', 341, { artists: [main('Marlo Venn')] }),
      track(4, 'Breakwater', 198, { artists: [main('Marlo Venn')] }),
      track(5, 'Harbour Lights', 402, { artists: [main('Marlo Venn')] }),
      track(6, 'Lantern', 265, { artists: [main('Marlo Venn')] })
    ]
  },
  {
    id: 'va',
    name: 'Compilation',
    metadata: {
      artists: ['Kiko Arden', 'Delphine Sato', 'Rua', 'The Ostler Five'].map(main),
      title: 'Night Shift, Vol. 2',
      year: '2019',
      label: 'Tessellate',
      catNo: 'TSL-CD-07',
      genres: ['House'],
      formats: 'CD',
      urls: ['https://www.discogs.com/release/1']
    },
    tracks: [
      track(1, 'Afterhours', 312, { artists: [main('Kiko Arden')] }),
      track(2, 'Neon Rain [Dub]', 401, { artists: [main('Delphine Sato')] }),
      track(3, 'Slow Burn', 356, { artists: [main('Rua')] }),
      track(4, 'Last Bus Home', 288, { artists: [main('The Ostler Five')] })
    ]
  },
  {
    id: 'discs',
    name: 'Two discs',
    metadata: {
      artists: [main('Halden Quartet')],
      title: 'Complete Sessions',
      year: '2008',
      label: 'Greyline',
      formats: 'CD',
      urls: ['https://musicbrainz.org/release/00000000-0000-0000-0000-000000000000']
    },
    tracks: [
      track(1, 'Opening', 245, { discNumber: '1', artists: [main('Halden Quartet')] }),
      track(2, 'Variation I', 312, { discNumber: '1', artists: [main('Halden Quartet')] }),
      track(1, 'Variation II', 298, { discNumber: '2', artists: [main('Halden Quartet')] }),
      track(2, 'Closing', 401, { discNumber: '2', artists: [main('Halden Quartet')] })
    ]
  },
  {
    id: 'guests',
    name: 'Features',
    metadata: {
      artists: [main('Sable'), main('June Okoro')],
      title: 'Two Rooms',
      year: '2023',
      genres: ['Hip Hop'],
      formats: 'WEB',
      sourceUrl: 'https://www.deezer.com/album/1'
    },
    tracks: [
      track(1, 'Intro', 64),
      track(2, 'Paper Walls', 201, { artists: [main('Sable'), guest('Theo Marsh')] }),
      track(3, 'Corners', 188, { artists: [main('June Okoro'), guest('Ama'), guest('Lux Ruiz')] }),
      track(4, 'Outro', 92)
    ]
  },
  {
    id: 'bare',
    name: 'Sparse',
    metadata: {
      artists: [main('Unnamed Tapes')],
      title: 'Untitled'
    },
    tracks: [track(1, 'Side A', 0), track(2, 'Side B', 0)]
  }
]

/** Self-contained prompt so another AI can edit a template with Gravlax's exact rules. */
export function buildAlbumTemplateAiPrompt(currentTemplate: string): string {
  return buildTemplateAiPrompt({
    intro: 'Help me edit my Gravlax album description template.',
    fieldsHeading: 'Release fields',
    trackHeading: 'Track fields (inside {% for track in tracks %})',
    fields: ALBUM_TEMPLATE_FIELDS,
    bbcodeNotes: [
      '- Never wrap "Various Artists" in [artist]…[/artist]; {{ artist_bbcode }} handles that for you.'
    ],
    validationRules: [
      '- Output must be at least 10 characters and always include the album title, album artist, and tracks/tracklist.',
      '- Wrap optional fields (such as year, label, catalog, genres, formats, comment, source_url, total_duration, track_artist, track_artist_bbcode, duration, disc_start) in {% if … %}.'
    ],
    currentTemplate
  })
}
