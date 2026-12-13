export const SPECTRAL_PLACEHOLDER_BODY =
  '[hide=Spectrals]\nSpectral images will be hosted and inserted at submit time.\n[/hide]'

export const SPECTRAL_PLACEHOLDER = `${SPECTRAL_PLACEHOLDER_BODY}\n`

export function substituteSpectralBbcode(description: string, bbcode: string): string {
  if (!description.includes(SPECTRAL_PLACEHOLDER_BODY)) return description
  let matchedBare = false
  let out = ''
  let pos = 0
  while (pos < description.length) {
    const at = description.indexOf(SPECTRAL_PLACEHOLDER_BODY, pos)
    if (at < 0) {
      out += description.slice(pos)
      break
    }
    out += description.slice(pos, at)
    const after = at + SPECTRAL_PLACEHOLDER_BODY.length
    if (description[after] === '\r' && description[after + 1] === '\n') {
      out += bbcode
      pos = after + 2
    } else if (description[after] === '\n') {
      out += bbcode
      pos = after + 1
    } else {
      matchedBare = true
      out += bbcode.trimEnd()
      pos = after
    }
  }
  return matchedBare && !bbcode ? out.trimEnd() : out
}

/** Hide the submit-time marker when the user chose not to host any spectrals. */
export function spectralDescriptionPreview(
  description: string,
  selectedIds: readonly number[]
): string {
  return selectedIds.length === 0 ? substituteSpectralBbcode(description, '') : description
}
