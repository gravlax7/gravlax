import { describe, expect, it } from 'vitest'
import { cleanReleaseTitle } from '../baseline'

describe('cleanReleaseTitle', () => {
  it('strips trailing EP and Single markers', () => {
    expect(cleanReleaseTitle('Midnight - EP')).toBe('Midnight')
    expect(cleanReleaseTitle('Midnight – EP')).toBe('Midnight')
    expect(cleanReleaseTitle('Midnight - Single')).toBe('Midnight')
    expect(cleanReleaseTitle('Midnight (EP)')).toBe('Midnight')
    expect(cleanReleaseTitle('Midnight [Single]')).toBe('Midnight')
  })

  it('leaves words and non-trailing markers intact', () => {
    expect(cleanReleaseTitle('Deep')).toBe('Deep')
    expect(cleanReleaseTitle('Sleep')).toBe('Sleep')
    expect(cleanReleaseTitle('Step Up')).toBe('Step Up')
    expect(cleanReleaseTitle('Single Ladies')).toBe('Single Ladies')
    expect(cleanReleaseTitle('Defeat the Sun')).toBe('Defeat the Sun')
    expect(cleanReleaseTitle('The EP')).toBe('The EP')
    expect(cleanReleaseTitle('Song (feat. Guest)')).toBe('Song (feat. Guest)')
  })

  it('returns empty string when the marker is the entire title', () => {
    expect(cleanReleaseTitle('- EP')).toBe('')
  })
})
