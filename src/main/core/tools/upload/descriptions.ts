import {
  formatDuration,
  formatTrackTitle,
  providerLabelForUrl,
  type TrackDescInput
} from '@shared/upload/albumDescription'
import { lossyReportPhrase } from '@shared/upload/lossyReport'
import {
  SPECTRAL_PLACEHOLDER,
  substituteSpectralBbcode
} from '@shared/upload/spectralDescription'

export { SPECTRAL_PLACEHOLDER, substituteSpectralBbcode } from '@shared/upload/spectralDescription'

export interface ReleaseDescInput {
  bitDepth?: number
  sampleRate?: number
  hybrid?: boolean
  releaseDate?: string
  lossyMaster?: boolean
  sourceMedia?: string
  sourceUrl?: string
  metadataUrls?: string[]
  tracks?: TrackDescInput[]
  includeTracklist?: boolean
  version: string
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

/**
 * Stands in for the spectral BBCode until submit, when the images are actually
 * hosted. `substituteSpectralBbcode` swaps it for the real thing, so this exact
 * string has to survive round-tripping through the release description field.
 */
export function spectralsPlaceholderBbcode(): string {
  return SPECTRAL_PLACEHOLDER
}

export interface SpectralBbcodeEntry {
  filename: string
  fullUrl: string
  zoomUrl: string
}

export function makeSpectralBbcode(entries: SpectralBbcodeEntry[]): string {
  if (entries.length === 0) return ''
  let bbcode = '[hide=Spectrals]'
  for (const entry of entries) {
    // Brackets inside a [hide=…] label terminate the tag early.
    const filename = entry.filename.replace(/[[\]]/g, '_')
    bbcode += `[b]${filename} Full[/b]\n[img=${entry.fullUrl}]\n[hide=Zoomed][img=${entry.zoomUrl}][/hide]\n\n`
  }
  return `${bbcode}[/hide]\n`
}

/**
 * Replace the placeholder with the hosted spectrals.
 *
 * A description the user edited the placeholder out of is left alone: they
 * removed it on purpose, and re-inserting it somewhere arbitrary is worse than
 * honouring the edit.
 */
export const SOURCE_TORRENT_PLACEHOLDER = '[i]FLAC torrent URL will be inserted at submit.[/i]'

export function substituteSourceTorrentUrl(description: string, url: string): string {
  if (!description.includes(SOURCE_TORRENT_PLACEHOLDER)) return description
  return description.replace(SOURCE_TORRENT_PLACEHOLDER, url)
}

/**
 * Transcodes are reported against the original's approval, so the report points
 * at the source torrent and folds the original comment away.
 */
export function wrapTranscodeLossyComment(sourceUrl: string, comment: string): string {
  const body = comment.trim()
  if (!body) return `Transcode of ${sourceUrl}\n`
  return `Transcode of ${sourceUrl}\n[hide=Lossy comment of original torrent]${body}[/hide]\n`
}

export function generateReleaseDescription(input: ReleaseDescInput): string {
  let description = spectralsPlaceholderBbcode()

  description += generateAudioDetails(input)

  if (input.releaseDate) {
    description += `Released on [b]${input.releaseDate}[/b]\n`
  }

  if (input.includeTracklist && !input.hybrid) {
    for (const track of input.tracks ?? []) {
      description += `${formatTrackTitle(track)} [i](${formatDuration(track.durationSeconds)})[/i]\n`
    }
    if ((input.tracks ?? []).length > 0) description += '\n'
  }

  if (input.lossyMaster) {
    description += `[u]Lossy Notes:[/u]\nReported as ${lossyReportPhrase(input.sourceMedia)}.\n\n`
  }

  if (input.sourceUrl) {
    const label = providerLabelForUrl(input.sourceUrl)
    description += `[b]More info:[/b] [url=${input.sourceUrl}]${label}[/url]\n`
  }

  const moreInfo = generateSourceLinks(input.metadataUrls, input.sourceUrl)
  if (moreInfo) {
    description += `[b]More info:[/b] ${moreInfo}\n`
  }

  description += `[hr]Uploaded with [b]gravlax[/b] v${input.version}`
  return description
}

export function generateAudioDetails(
  input: Pick<ReleaseDescInput, 'bitDepth' | 'sampleRate' | 'hybrid' | 'tracks'>
): string {
  const sampleRate = (input.sampleRate ?? 0) / 1000
  let result = ''
  if (input.hybrid) {
    result = '[b]Mixed audio properties[/b]\n'
  } else if (input.bitDepth && sampleRate > 0) {
    result += `[b]${input.bitDepth} bit [color=#2E86C1]${sampleRate.toFixed(1)}[/color] kHz[/b]\n`
  } else if (sampleRate > 0) {
    result += `${sampleRate.toFixed(1)} kHz\n`
  }
  if (!input.hybrid) return result

  for (const track of input.tracks ?? []) {
    const depth = track.bitDepth ?? 0
    const rate = (track.sampleRate ?? 0) / 1000
    const properties = depth > 0 && rate > 0
      ? ` [${depth} bit / ${rate.toFixed(1)} kHz]`
      : rate > 0
        ? ` [${rate.toFixed(1)} kHz]`
        : ''
    result += `${formatTrackTitle(track)} [i](${formatDuration(track.durationSeconds)})[/i]${properties}\n`
  }
  if ((input.tracks ?? []).length > 0) result += '\n'
  return result
}
