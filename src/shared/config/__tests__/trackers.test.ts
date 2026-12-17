import { describe, expect, it } from 'vitest'
import type { Config, TrackerConfig } from '@shared/types/config'
import {
  canEnableRedactedImageHost,
  enabledTrackerOptions,
  isTrackerConfigured
} from '@shared/config/trackers'

const emptyTracker: TrackerConfig = {
  enabled: false,
  siteUrl: '',
  announceUrl: '',
  apiKey: '',
  sessionCookie: '',
  coverImageHost: ''
}

function cfgWithRedacted(tracker: TrackerConfig): Config {
  return {
    appearance: { theme: 'system' },
    directories: { source: '', torrents: '', seeding: '', workspace: '' },
    tools: { sox: '', flac: '', metaflac: '', lame: '' },
    trackers: {
      redacted: tracker,
      orpheus: { ...emptyTracker }
    },
    metadataProviders: {
      musicBrainz: { enabled: true },
      deezer: { enabled: true },
      bandcamp: { enabled: true },
      discogs: { enabled: false, token: '' },
      requestTimeoutSeconds: 10
    },
    imageHosts: {
      thesungod: { enabled: false, apiKey: '' },
      imgbb: { enabled: false, apiKey: '' },
      catbox: { enabled: false },
      ptscreens: { enabled: false, apiKey: '' }
    },
    torrentClient: {
      enabled: false,
      url: '',
      allowInsecureHTTP: false,
      useApiKey: false,
      apiKey: '',
      username: '',
      password: '',
      basicAuthUsername: '',
      basicAuthPassword: '',
      category: '',
      useAutoTMM: false,
      savePath: '',
      startPaused: false
    },
    transfer: {
      enabled: false,
      host: '',
      port: 22,
      username: '',
      password: '',
      useAgent: false,
      privateKeyPath: '',
      remotePath: ''
    },
    naming: {
      releaseFolderTemplate: '{artists} - {title}',
      trackFileTemplate: '{trackNumber}. {title}',
      useVariousArtistsTrackFileTemplate: true,
      variousArtistsTrackFileTemplate: '{trackNumber}. {artist} - {title}',
      multiDiscFolderTemplate: 'Disc {discNumber}'
    },
    descriptions: {
      albumTemplate: '{{ artist }} - {{ album }}\n{{ tracklist }}',
      releaseTemplate: '{{ spectrals }}',
      transcodeTemplate: '{{ transcode_process }}',
      includeFooter: true
    },
    spectral: {
      imageHost: '',
      defaultSpectralIds: 'Random',
      defaultSpectralIdsForLossyMasters: 'All'
    },
    cleanup: {
      archiveDirectory: '',
      deleteOriginalFolder: false,
      deleteTemporaryFiles: true,
      deleteSpectralsAfterUpload: false
    },
    workflow: {
      confirmBeforeWrites: true,
      useUpcAsCatNo: true,
      autoRepairFlacIntegrity: false,
      keepExistingTagsByDefault: false,
      openGroupsAfterUpload: false,
      skipTranscode: false,
      torrentPieceSize: 'Auto'
    }
  }
}

describe('trackers', () => {
  it('returns enabled trackers in catalog order', () => {
    const cfg = cfgWithRedacted({ ...emptyTracker, enabled: true })
    cfg.trackers.orpheus.enabled = true
    expect(enabledTrackerOptions(cfg)).toEqual(['redacted', 'orpheus'])

    cfg.trackers.redacted.enabled = false
    expect(enabledTrackerOptions(cfg)).toEqual(['orpheus'])
  })

  it('treats a tracker as configured only when enabled with urls and credentials', () => {
    expect(isTrackerConfigured(emptyTracker)).toBe(false)
    expect(
      isTrackerConfigured({
        ...emptyTracker,
        enabled: true,
        siteUrl: 'redacted.example',
        announceUrl: 'announce.redacted.example',
        apiKey: 'key'
      })
    ).toBe(true)
    expect(
      isTrackerConfigured({
        ...emptyTracker,
        enabled: true,
        siteUrl: 'redacted.example',
        announceUrl: 'announce.redacted.example',
        sessionCookie: 'cookie'
      })
    ).toBe(true)
    expect(
      isTrackerConfigured({
        ...emptyTracker,
        enabled: true,
        siteUrl: 'redacted.example',
        announceUrl: 'announce.redacted.example'
      })
    ).toBe(false)
  })

  it('accepts old HTTP URLs until startup migration cleans them', () => {
    expect(
      isTrackerConfigured({
        ...emptyTracker,
        enabled: true,
        siteUrl: ' https://site.example/torrents.php ',
        announceUrl: 'https://announce.example/private-key/announce',
        apiKey: 'key'
      })
    ).toBe(true)
  })

  it('gates redacted image host on redacted tracker configuration', () => {
    expect(canEnableRedactedImageHost(cfgWithRedacted(emptyTracker))).toBe(false)
    expect(
      canEnableRedactedImageHost(
        cfgWithRedacted({
          ...emptyTracker,
          enabled: true,
          siteUrl: 'redacted.example',
          announceUrl: 'announce.redacted.example',
          apiKey: 'key'
        })
      )
    ).toBe(true)

    expect(
      canEnableRedactedImageHost(
        cfgWithRedacted({
          ...emptyTracker,
          enabled: true,
          siteUrl: 'redacted.example',
          announceUrl: 'announce.redacted.example',
          sessionCookie: 'cookie'
        })
      )
    ).toBe(false)
  })
})
