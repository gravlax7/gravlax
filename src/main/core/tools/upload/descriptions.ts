import {
  DEFAULT_RELEASE_TEMPLATE,
  renderReleaseDescription,
  type ReleaseTemplateInput
} from '@shared/upload/releaseDescription'
import { SPECTRAL_PLACEHOLDER } from '@shared/upload/spectralDescription'

export { SPECTRAL_PLACEHOLDER, substituteSpectralBbcode } from '@shared/upload/spectralDescription'
export {
  SOURCE_TORRENT_PLACEHOLDER,
  generateSourceLinks,
  substituteSourceTorrentUrl
} from '@shared/upload/releaseDescription'

export type ReleaseDescInput = ReleaseTemplateInput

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
 * Transcodes are reported against the original's approval, so the report points
 * at the source torrent and folds the original comment away.
 */
export function wrapTranscodeLossyComment(sourceUrl: string, comment: string): string {
  const body = comment.trim()
  if (!body) return `Transcode of ${sourceUrl}\n`
  return `Transcode of ${sourceUrl}\n[hide=Lossy comment of original torrent]${body}[/hide]\n`
}

export function generateReleaseDescription(
  input: ReleaseDescInput,
  template: string = DEFAULT_RELEASE_TEMPLATE
): string {
  return renderReleaseDescription(template, input)
}
