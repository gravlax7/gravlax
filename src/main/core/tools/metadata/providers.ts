import type { Config } from '@shared/types/config'
import type { Provider } from './base'
import { BANDCAMP_NAME, createBandcampProvider } from './bandcamp'
import { createDeezerProvider, DEEZER_NAME } from './deezer'
import { createDiscogsProvider, DISCOGS_NAME } from './discogs'
import { timeoutMsFromConfig } from './http'
import { createMusicBrainzProvider, MUSICBRAINZ_NAME } from './musicbrainz'

export interface ProviderDefinition {
  name: string
  enabled: boolean
  /** The settings its health row depends on. */
  settings: unknown
}

export function providerDefinitions(cfg: Config): ProviderDefinition[] {
  const m = cfg.metadataProviders
  return [
    { name: MUSICBRAINZ_NAME, enabled: m.musicBrainz.enabled, settings: m.musicBrainz },
    { name: DEEZER_NAME, enabled: m.deezer.enabled, settings: m.deezer },
    { name: BANDCAMP_NAME, enabled: m.bandcamp.enabled, settings: m.bandcamp },
    { name: DISCOGS_NAME, enabled: m.discogs.enabled, settings: m.discogs }
  ]
}

export function createProviders(cfg: Config): Provider[] {
  const timeoutMs = timeoutMsFromConfig(cfg.metadataProviders.requestTimeoutSeconds)
  return [
    createMusicBrainzProvider(timeoutMs),
    createDeezerProvider(timeoutMs),
    createBandcampProvider(timeoutMs),
    createDiscogsProvider(cfg.metadataProviders.discogs.token, timeoutMs)
  ]
}
