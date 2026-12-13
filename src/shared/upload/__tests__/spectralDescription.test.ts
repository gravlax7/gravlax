import { describe, expect, it } from 'vitest'
import {
  SPECTRAL_PLACEHOLDER,
  SPECTRAL_PLACEHOLDER_BODY,
  spectralDescriptionPreview,
  substituteSpectralBbcode
} from '../spectralDescription'

describe('spectralDescriptionPreview', () => {
  const description = `${SPECTRAL_PLACEHOLDER}Release details`

  it('hides the spectral marker when no spectrals are selected', () => {
    expect(spectralDescriptionPreview(description, [])).toBe('Release details')
  })

  it('keeps the marker when spectrals will be hosted', () => {
    expect(spectralDescriptionPreview(description, [1])).toBe(description)
  })

  it('substitutes or strips the body marker at the end of a template without leaving blank lines', () => {
    const atBottom = `Release details\n\n${SPECTRAL_PLACEHOLDER_BODY}`
    const bbcode = '[hide=Spectrals][b]01.flac[/b][/hide]\n'

    expect(substituteSpectralBbcode(atBottom, bbcode)).toBe(
      'Release details\n\n[hide=Spectrals][b]01.flac[/b][/hide]'
    )
    expect(substituteSpectralBbcode(atBottom, '')).toBe('Release details')
    expect(spectralDescriptionPreview(atBottom, [])).toBe('Release details')
  })

  it('preserves $ sequences and replaces every spectral placeholder', () => {
    const bbcode = "[hide=Spectrals][b]$$ & $& $' $`[/b][/hide]\n"
    const repeated = `${SPECTRAL_PLACEHOLDER}Middle\n\n${SPECTRAL_PLACEHOLDER_BODY}`
    expect(substituteSpectralBbcode(repeated, bbcode)).toBe(
      `${bbcode}Middle\n\n${bbcode.trimEnd()}`
    )
  })

  it('consumes CRLF after the spectral placeholder', () => {
    const crlf = `${SPECTRAL_PLACEHOLDER_BODY}\r\nRelease details`
    expect(substituteSpectralBbcode(crlf, '')).toBe('Release details')
    expect(substituteSpectralBbcode(crlf, '[hide=Spectrals]x[/hide]\n')).toBe(
      '[hide=Spectrals]x[/hide]\nRelease details'
    )
  })
})
