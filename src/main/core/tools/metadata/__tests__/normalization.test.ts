import { describe, expect, it } from 'vitest'
import { STANDARD_RELEASE_TYPES } from '@shared/upload/releaseTypes'
import { inferReleaseType, mapReleaseTypeToken, normalizeProviderArtistRole } from '../normalization'

describe('normalizeProviderArtistRole', () => {
  it.each(['', 'main', 'primary'])('maps %j to main', (role) => {
    expect(normalizeProviderArtistRole(role)).toBe('main')
  })

  it.each(['featured', 'featuring', 'feat', 'ft', 'ft.'])('maps %s to guest', (role) => {
    expect(normalizeProviderArtistRole(role)).toBe('guest')
  })

  it('uses the shared artist-role cleanup for other roles', () => {
    expect(normalizeProviderArtistRole('  Remixer  ')).toBe('remixer')
    expect(normalizeProviderArtistRole('mix-DJ')).toBe('dj/compiler')
    expect(normalizeProviderArtistRole('DJ Mixer')).toBe('dj/compiler')
  })
})

describe('release type normalization', () => {
  it('maps live tokens and titles to Live album', () => {
    expect(mapReleaseTypeToken('live')).toBe('Live album')
    expect(mapReleaseTypeToken('live album')).toBe('Live album')
    expect(inferReleaseType('', 'Live in Paris', 10)).toBe('Live album')
  })

  it('produces only standard release types from mapReleaseTypeToken', () => {
    const standard = new Set<string>(STANDARD_RELEASE_TYPES)
    for (const token of [
      'album',
      'ep',
      'single',
      'compilation',
      'anthology',
      'soundtrack',
      'remix',
      'live album',
      'live',
      'interview',
      'dj-mix',
      'dj mix',
      'mixtape/street',
      'mixtape'
    ]) {
      expect(standard.has(mapReleaseTypeToken(token))).toBe(true)
    }
  })
})
