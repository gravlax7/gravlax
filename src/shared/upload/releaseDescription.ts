import { dateYear } from '@shared/tags/dates'
import type { Artist } from '@shared/types/upload'
import {
  formatDuration,
  formatTrackTitle,
  isMultiDisc,
  padTrackNumber,
  providerLabelForUrl,
  type DescriptionSample,
  type TrackDescInput
} from './albumDescription'
import { lossyReportPhrase } from './lossyReport'
import { SPECTRAL_PLACEHOLDER_BODY } from './spectralDescription'
import {
  blockingTemplateErrors,
  buildTemplateAiPrompt,
  checkTemplateSamples,
  type TemplateCheck,
  type TemplateField
} from './templateCheck'
import { parseTemplate, renderTemplate, type TemplateContext, type TemplateFields } from './templateRender'

export type DescriptionTemplateKind = 'album' | 'release' | 'transcode'

export interface ReleaseTemplateInput {
  bitDepth?: number
  sampleRate?: number
  hybrid?: boolean
  lossyMaster?: boolean
  sourceMedia?: string
  sourceUrl?: string
  metadataUrls?: string[]
  year?: string
  editionTitle?: string
  label?: string
  catNo?: string
  comment?: string
  tracks?: TrackDescInput[]
  version: string
}

export interface ReleaseDescriptionSample {
  id: string
  name: string
  input: ReleaseTemplateInput
}

export interface CurrentDescriptionSamples {
  album: DescriptionSample
  release: ReleaseDescriptionSample
}

export interface TranscodeTemplateInput {
  format: 'MP3' | 'FLAC'
  encoding: string
  bitrate?: string
  bitDepth?: number
  sampleRate?: number
  hybrid?: boolean
  tracks?: TrackDescInput[]
  transcodeProcess: string
  version: string
}

export interface TranscodeDescriptionSample {
  id: string
  name: string
  input: TranscodeTemplateInput
}

export const SOURCE_TORRENT_PLACEHOLDER = '[i]FLAC torrent URL will be inserted at submit.[/i]'

export function substituteSourceTorrentUrl(description: string, url: string): string {
  if (!description.includes(SOURCE_TORRENT_PLACEHOLDER)) return description
  return description.replaceAll(SOURCE_TORRENT_PLACEHOLDER, () => url)
}

export function generateSourceLinks(urls: string[] | undefined, excludeUrl?: string): string {
  const excluded = excludeUrl?.trim() ?? ''
  const links: string[] = []
  for (const raw of urls ?? []) {
    const url = raw.trim()
    if (!url || url === excluded) continue
    const label = providerLabelForUrl(url)
    links.push(`[url=${url}]${label}[/url]`)
  }
  return links.join(' | ')
}

export function formatAudioDetails(
  input: Pick<ReleaseTemplateInput, 'bitDepth' | 'sampleRate' | 'hybrid' | 'tracks'>
): string {
  const sampleRate = (input.sampleRate ?? 0) / 1000
  if (!input.hybrid) {
    if (input.bitDepth && sampleRate > 0) {
      return `[b]${input.bitDepth} bit [color=#2E86C1]${sampleRate.toFixed(1)}[/color] kHz[/b]`
    }
    return sampleRate > 0 ? `${sampleRate.toFixed(1)} kHz` : ''
  }

  const lines = ['[b]Mixed audio properties[/b]']
  for (const track of input.tracks ?? []) {
    const depth = track.bitDepth ?? 0
    const rate = (track.sampleRate ?? 0) / 1000
    const properties = depth > 0 && rate > 0
      ? ` [${depth} bit / ${rate.toFixed(1)} kHz]`
      : rate > 0
        ? ` [${rate.toFixed(1)} kHz]`
        : ''
    lines.push(`${formatTrackTitle(track)} [i](${formatDuration(track.durationSeconds)})[/i]${properties}`)
  }
  if ((input.tracks ?? []).length > 0) lines.push('')
  return lines.join('\n')
}

export function gravlaxFooter(version?: string): string {
  const v = (version ?? '').trim()
  return v ? `[hr]Uploaded with [b]gravlax[/b] v${v}` : '[hr]Uploaded with [b]gravlax[/b]'
}

function appendGravlaxFooter(
  text: string,
  version: string | undefined,
  includeFooter: boolean
): string {
  if (!includeFooter || /\bgravlax\b/i.test(text)) return text
  const footer = gravlaxFooter(version)
  return text ? `${text}\n${footer}` : footer
}

export const DEFAULT_RELEASE_TEMPLATE = `{{ spectrals }}
{% if audio_details %}
{{ audio_details }}
{% endif %}
{% if lossy_report %}
[u]Lossy Notes:[/u]
Reported as {{ lossy_report }}.

{% endif %}
{% if source_url %}
[b]More info:[/b] [url={{ source_url }}]{{ source }}[/url]
{% endif %}
{% if other_links %}
[b]More info:[/b] {{ other_links }}
{% endif %}`

export const RELEASE_TEMPLATE_FIELDS: TemplateField[] = [
  { name: 'spectrals', description: 'Placeholder replaced by hosted spectrals on submit.' },
  { name: 'audio_details', description: 'Ready-made bit depth, sample rate, or mixed-track list.' },
  { name: 'bit_depth', description: 'Bit depth when uniform (16 or 24).' },
  { name: 'sample_rate', description: 'Sample rate in kHz when uniform (44.1, 96.0…).' },
  { name: 'mixed_audio', description: 'Set when tracks have mixed bit depths or sample rates.' },
  { name: 'media', description: 'Source media, such as WEB or CD.' },
  { name: 'lossy_report', description: 'Lossy phrase ("lossy WEB" or "lossy master") when flagged.' },
  { name: 'source_url', description: 'Chosen metadata source URL.' },
  { name: 'source', description: 'Metadata source name, such as Bandcamp.' },
  { name: 'other_links', description: 'BBCode links to other metadata URLs.' },
  { name: 'year', description: 'Edition release year.' },
  { name: 'edition_title', description: 'Edition title, such as Deluxe Edition.' },
  { name: 'label', description: 'Record label.' },
  { name: 'catalog', description: 'Catalog number.' },
  { name: 'comment', description: 'Release comment tag.' },
  { name: 'version', description: 'Gravlax app version.' },
  { name: 'tracks', description: 'Track list for {% for track in tracks %}.' },
  { name: 'number', description: 'Zero-padded track number (01, 02…).', track: true },
  { name: 'title', description: 'Track title, with guests as feat.', track: true },
  { name: 'duration', description: 'Track length, such as 3:45.', track: true },
  { name: 'bit_depth', description: 'Track bit depth (16 or 24).', track: true },
  { name: 'sample_rate', description: 'Track sample rate in kHz (44.1…).', track: true },
  { name: 'disc', description: 'Disc number.', track: true },
  { name: 'disc_start', description: 'Set on the first track of each disc on multi-disc albums.', track: true }
]

export const RELEASE_TEMPLATE_SCHEMA: TemplateFields = {
  names: RELEASE_TEMPLATE_FIELDS.filter((f) => !f.track).map((f) => f.name),
  lists: { tracks: RELEASE_TEMPLATE_FIELDS.filter((f) => f.track).map((f) => f.name) }
}

function formatKhz(sampleRate: number | undefined): string {
  return sampleRate && sampleRate > 0 ? (sampleRate / 1000).toFixed(1) : ''
}

function formatBitDepth(bitDepth: number | undefined): string {
  return bitDepth && bitDepth > 0 ? String(bitDepth) : ''
}

function buildReleaseTrackRows(tracks: TrackDescInput[]): Array<Record<string, string>> {
  const multiDisc = isMultiDisc(tracks)
  let lastDisc = ''
  return tracks.map((track) => {
    const disc = String(Number.parseInt(track.discNumber ?? '', 10) || 1)
    const discStart = multiDisc && disc !== lastDisc ? 'yes' : ''
    lastDisc = disc
    return {
      number: padTrackNumber(track.trackNumber),
      title: formatTrackTitle(track),
      duration: track.durationSeconds > 0 ? formatDuration(track.durationSeconds) : '',
      bit_depth: formatBitDepth(track.bitDepth),
      sample_rate: formatKhz(track.sampleRate),
      disc,
      disc_start: discStart
    }
  })
}

export function buildReleaseDescriptionContext(input: ReleaseTemplateInput): TemplateContext {
  const tracks = input.tracks ?? []
  const sourceUrl = (input.sourceUrl ?? '').trim()
  return {
    spectrals: SPECTRAL_PLACEHOLDER_BODY,
    audio_details: formatAudioDetails(input),
    bit_depth: input.hybrid ? '' : formatBitDepth(input.bitDepth),
    sample_rate: input.hybrid ? '' : formatKhz(input.sampleRate),
    mixed_audio: input.hybrid ? 'yes' : '',
    media: (input.sourceMedia ?? '').trim(),
    lossy_report: input.lossyMaster ? lossyReportPhrase(input.sourceMedia) : '',
    source_url: sourceUrl,
    source: sourceUrl ? providerLabelForUrl(sourceUrl) : '',
    other_links: generateSourceLinks(input.metadataUrls, sourceUrl),
    year: dateYear(input.year),
    edition_title: (input.editionTitle ?? '').trim(),
    label: (input.label ?? '').trim(),
    catalog: (input.catNo ?? '').trim(),
    comment: (input.comment ?? '').trim(),
    version: (input.version ?? '').trim(),
    tracks: buildReleaseTrackRows(tracks)
  }
}

export function renderReleaseDescription(
  template: string,
  input: ReleaseTemplateInput,
  options?: { includeFooter?: boolean }
): string {
  const { nodes } = parseTemplate(template)
  const text = renderTemplate(nodes, buildReleaseDescriptionContext(input)).text.trimEnd()
  return appendGravlaxFooter(text, input.version, options?.includeFooter ?? true)
}

export function checkReleaseTemplate(
  template: string,
  samples: readonly ReleaseDescriptionSample[],
  options?: { includeFooter?: boolean }
): TemplateCheck {
  const includeFooter = options?.includeFooter ?? true
  return checkTemplateSamples({
    template,
    schema: RELEASE_TEMPLATE_SCHEMA,
    samples,
    buildContext: (sample) => buildReleaseDescriptionContext(sample.input),
    formatText: (text, sample) => appendGravlaxFooter(text, sample.input.version, includeFooter),
    extraProblems: (text) =>
      text.includes(SPECTRAL_PLACEHOLDER_BODY)
        ? []
        : [
            {
              severity: 'warning',
              message: '{{ spectrals }} is missing, so hosted spectrals will not be inserted at submit.'
            }
          ]
  })
}

export function releaseTemplateErrors(template: string): string[] {
  return blockingTemplateErrors(checkReleaseTemplate(template, RELEASE_DESCRIPTION_SAMPLES))
}

export const DEFAULT_TRANSCODE_TEMPLATE = `{% if audio_details %}
{{ audio_details }}
{% endif %}
[b]Source:[/b] {{ source_torrent }}
[b]Transcode process:[/b] {{ transcode_process }}`

export const TRANSCODE_TEMPLATE_FIELDS: TemplateField[] = [
  { name: 'source_torrent', description: 'Placeholder replaced by the source FLAC torrent URL on submit.' },
  { name: 'transcode_process', description: 'Command or SoX note for the transcode or conversion.' },
  { name: 'audio_details', description: 'Output bit depth, sample rate, or mixed-track list (FLAC only).' },
  { name: 'format', description: 'Output format (MP3 or FLAC).' },
  { name: 'encoding', description: 'Target encoding label, such as V0 (VBR) or Lossless.' },
  { name: 'bitrate', description: 'MP3 bitrate preset (V0 or 320).' },
  { name: 'bit_depth', description: 'Output bit depth for uniform FLAC conversions (16 or 24).' },
  { name: 'sample_rate', description: 'Output sample rate in kHz for uniform FLAC conversions (48.0…).' },
  { name: 'mixed_audio', description: 'Set when a FLAC conversion keeps mixed sample rates.' },
  { name: 'version', description: 'Gravlax app version.' },
  { name: 'tracks', description: 'Output track list for FLAC conversions inside {% for track in tracks %}.' },
  { name: 'number', description: 'Zero-padded track number (01, 02…).', track: true },
  { name: 'title', description: 'Track title, with guests as feat.', track: true },
  { name: 'duration', description: 'Track length, such as 3:45.', track: true },
  { name: 'bit_depth', description: 'Output track bit depth (16 or 24).', track: true },
  { name: 'sample_rate', description: 'Output track sample rate in kHz (44.1…).', track: true }
]

export const TRANSCODE_TEMPLATE_SCHEMA: TemplateFields = {
  names: TRANSCODE_TEMPLATE_FIELDS.filter((f) => !f.track).map((f) => f.name),
  lists: { tracks: TRANSCODE_TEMPLATE_FIELDS.filter((f) => f.track).map((f) => f.name) }
}

export function buildTranscodeDescriptionContext(input: TranscodeTemplateInput): TemplateContext {
  const isFlac = input.format === 'FLAC'
  const tracks = isFlac ? input.tracks ?? [] : []
  return {
    source_torrent: SOURCE_TORRENT_PLACEHOLDER,
    transcode_process: input.transcodeProcess.trimEnd(),
    audio_details: isFlac ? formatAudioDetails(input) : '',
    format: input.format,
    encoding: input.encoding,
    bitrate: (input.bitrate ?? '').trim(),
    bit_depth: isFlac && !input.hybrid ? formatBitDepth(input.bitDepth) : '',
    sample_rate: isFlac && !input.hybrid ? formatKhz(input.sampleRate) : '',
    mixed_audio: isFlac && input.hybrid ? 'yes' : '',
    version: (input.version ?? '').trim(),
    tracks: tracks.map((track) => ({
      number: padTrackNumber(track.trackNumber),
      title: formatTrackTitle(track),
      duration: track.durationSeconds > 0 ? formatDuration(track.durationSeconds) : '',
      bit_depth: formatBitDepth(track.bitDepth),
      sample_rate: formatKhz(track.sampleRate)
    }))
  }
}

export function renderTranscodeDescription(
  template: string,
  input: TranscodeTemplateInput,
  options?: { includeFooter?: boolean }
): string {
  const { nodes } = parseTemplate(template)
  const text = renderTemplate(nodes, buildTranscodeDescriptionContext(input)).text.trimEnd()
  return appendGravlaxFooter(text, input.version, options?.includeFooter ?? true)
}

export function checkTranscodeTemplate(
  template: string,
  samples: readonly TranscodeDescriptionSample[],
  options?: { includeFooter?: boolean }
): TemplateCheck {
  const includeFooter = options?.includeFooter ?? true
  return checkTemplateSamples({
    template,
    schema: TRANSCODE_TEMPLATE_SCHEMA,
    samples,
    buildContext: (sample) => buildTranscodeDescriptionContext(sample.input),
    formatText: (text, sample) => appendGravlaxFooter(text, sample.input.version, includeFooter),
    extraProblems: (text) =>
      text.includes(SOURCE_TORRENT_PLACEHOLDER)
        ? []
        : [
            {
              severity: 'warning',
              message: '{{ source_torrent }} is missing, so the source FLAC torrent URL will not be inserted at submit.'
            }
          ]
  })
}

export function transcodeTemplateErrors(template: string): string[] {
  return blockingTemplateErrors(checkTranscodeTemplate(template, TRANSCODE_DESCRIPTION_SAMPLES))
}

const guest = (name: string): Artist => ({ name, role: 'guest' })
const track = (
  trackNumber: number,
  title: string,
  durationSeconds: number,
  extra?: Partial<TrackDescInput>
): TrackDescInput => ({
  trackNumber: String(trackNumber),
  title,
  durationSeconds,
  ...extra
})

export const RELEASE_DESCRIPTION_SAMPLES: ReleaseDescriptionSample[] = [
  {
    id: 'web-16',
    name: '16-bit WEB',
    input: {
      bitDepth: 16,
      sampleRate: 44100,
      sourceMedia: 'WEB',
      sourceUrl: 'https://marlovenn.bandcamp.com/album/quiet-harbour',
      metadataUrls: [
        'https://marlovenn.bandcamp.com/album/quiet-harbour',
        'https://musicbrainz.org/release/00000000-0000-0000-0000-000000000000'
      ],
      year: '2021-03-12',
      label: 'Northlight Records',
      catNo: 'NLR-042',
      tracks: [
        track(1, 'First Light', 214, { bitDepth: 16, sampleRate: 44100 }),
        track(2, 'Low Tide', 287, { bitDepth: 16, sampleRate: 44100 })
      ],
      version: '0.7.3'
    }
  },
  {
    id: 'mixed-24',
    name: '24-bit mixed',
    input: {
      bitDepth: 24,
      sampleRate: 96000,
      hybrid: true,
      sourceMedia: 'WEB',
      sourceUrl: 'https://www.qobuz.com/album/1',
      metadataUrls: ['https://www.qobuz.com/album/1', 'https://www.discogs.com/release/1'],
      year: '2023',
      editionTitle: 'Deluxe Edition',
      label: 'Greyline',
      catNo: 'GL-09',
      comment: 'Includes bonus dub mix',
      tracks: [
        track(1, 'Paper Walls', 201, {
          bitDepth: 16,
          sampleRate: 44100,
          artists: [guest('Theo Marsh')]
        }),
        track(2, 'Neon Rain [Dub]', 401, { bitDepth: 24, sampleRate: 96000 })
      ],
      version: '0.7.3'
    }
  },
  {
    id: 'lossy-web',
    name: 'Lossy WEB',
    input: {
      bitDepth: 16,
      sampleRate: 44100,
      lossyMaster: true,
      sourceMedia: 'WEB',
      sourceUrl: 'https://www.deezer.com/album/1',
      year: '2024',
      tracks: [
        track(1, 'Side A', 180, { bitDepth: 16, sampleRate: 44100 }),
        track(2, 'Side B', 195, { bitDepth: 16, sampleRate: 44100 })
      ],
      version: '0.7.3'
    }
  },
  {
    id: 'cd-bare',
    name: 'Sparse CD',
    input: {
      bitDepth: 16,
      sampleRate: 44100,
      sourceMedia: 'CD',
      tracks: [
        track(1, 'Opening', 245, { discNumber: '1', bitDepth: 16, sampleRate: 44100 }),
        track(1, 'Closing', 310, { discNumber: '2', bitDepth: 16, sampleRate: 44100 })
      ],
      version: '0.7.3'
    }
  }
]

export const TRANSCODE_DESCRIPTION_SAMPLES: TranscodeDescriptionSample[] = [
  {
    id: 'mp3-v0',
    name: 'MP3 V0',
    input: {
      format: 'MP3',
      encoding: 'V0 (VBR)',
      bitrate: 'V0',
      transcodeProcess:
        '[code]flac -Vdsc -- input.flac | lame -S -V 0 --vbr-new --ignore-tag-errors - output.mp3[/code]',
      version: '0.7.3'
    }
  },
  {
    id: 'mp3-320',
    name: 'MP3 320',
    input: {
      format: 'MP3',
      encoding: '320',
      bitrate: '320',
      transcodeProcess:
        '[code]flac -Vdsc -- input.flac | lame -S -h -b 320 --ignore-tag-errors - output.mp3[/code]',
      version: '0.7.3'
    }
  },
  {
    id: 'flac-16-48',
    name: '16-bit 48 kHz',
    input: {
      format: 'FLAC',
      encoding: 'Lossless',
      bitDepth: 16,
      sampleRate: 48000,
      tracks: [
        track(1, 'First Light', 214, { bitDepth: 16, sampleRate: 48000 }),
        track(2, 'Low Tide', 287, { bitDepth: 16, sampleRate: 48000 })
      ],
      transcodeProcess: '[code]sox input.flac -R -G -b 16 output.flac rate -v -L 48000 dither[/code]',
      version: '0.7.3'
    }
  },
  {
    id: 'flac-16-mixed',
    name: '16-bit mixed',
    input: {
      format: 'FLAC',
      encoding: 'Lossless',
      bitDepth: 16,
      sampleRate: 48000,
      hybrid: true,
      tracks: [
        track(1, 'First Light', 214, { bitDepth: 16, sampleRate: 44100 }),
        track(2, 'Neon Rain [Dub]', 401, { bitDepth: 16, sampleRate: 48000 })
      ],
      transcodeProcess:
        'SoX processes 24-bit tracks with -R -G -b 16 and dither. For those tracks, it resamples rates in the 44.1 kHz family to 44.1 kHz and rates in the 48 kHz family to 48 kHz. Other rates stay unchanged. Existing 16-bit FLAC tracks are copied unchanged.',
      version: '0.7.3'
    }
  }
]

export function buildReleaseTemplateAiPrompt(currentTemplate: string): string {
  return buildTemplateAiPrompt({
    intro: 'Help me edit my Gravlax source release description template (used for the original FLAC upload).',
    fieldsHeading: 'Release fields',
    trackHeading: 'Track fields (inside {% for track in tracks %})',
    fields: RELEASE_TEMPLATE_FIELDS,
    validationRules: [
      '- Keep {{ spectrals }} in the output so hosted spectral images are inserted at submit time. Do not wrap it in another [hide=…] tag (it already outputs a [hide=Spectrals] block).',
      '- Wrap optional fields (such as audio_details, bit_depth, sample_rate, mixed_audio, lossy_report, source_url, other_links, year, edition_title, label, catalog, comment, duration, disc_start) in {% if … %}.',
      '- Do not add an "Uploaded with gravlax" footer unless asked; Gravlax appends it automatically when enabled.'
    ],
    currentTemplate
  })
}

export function buildTranscodeTemplateAiPrompt(currentTemplate: string): string {
  return buildTemplateAiPrompt({
    intro: 'Help me edit my Gravlax transcode description template (used for MP3 transcodes and 16-bit FLAC downconverts).',
    fieldsHeading: 'Transcode fields',
    trackHeading: 'Track fields (inside {% for track in tracks %}, populated for FLAC conversions)',
    fields: TRANSCODE_TEMPLATE_FIELDS,
    validationRules: [
      '- Keep {{ source_torrent }} in the output so the uploaded FLAC torrent URL is inserted at submit time. Print it directly (not inside [url=…]), because the placeholder text before submit is italicized.',
      '- Wrap optional fields (such as audio_details, bitrate, bit_depth, sample_rate, mixed_audio, duration) in {% if … %}; MP3 transcodes leave audio_details and tracks empty.',
      '- Do not add an "Uploaded with gravlax" footer unless asked; Gravlax appends it automatically when enabled.'
    ],
    currentTemplate
  })
}
