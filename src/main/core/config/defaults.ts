import type { Config, SectionID } from '@shared/types/config'
import { UPLOAD_TRACKER_IDS } from '@shared/trackers'
import { DEFAULT_ALBUM_TEMPLATE } from '@shared/upload/albumDescription'
import { DEFAULT_RELEASE_TEMPLATE, DEFAULT_TRANSCODE_TEMPLATE } from '@shared/upload/releaseDescription'

function defaultTrackers(): Config['trackers'] {
  return Object.fromEntries(
    UPLOAD_TRACKER_IDS.map((id) => [
      id,
      {
        enabled: false,
        siteUrl: '',
        announceUrl: '',
        apiKey: '',
        sessionCookie: '',
        coverImageHost: ''
      }
    ])
  ) as Config['trackers']
}

export function defaultConfig(): Config {
  return {
    appearance: { theme: 'system' },
    directories: { source: '', torrents: '', seeding: '', workspace: '' },
    tools: { sox: '', flac: '', metaflac: '', lame: '' },
    trackers: defaultTrackers(),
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
      catbox: { enabled: true },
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
      releaseFolderTemplate: '{artists} - {title} ({year}) [{source} {format}]',
      trackFileTemplate: '{trackNumber}. {title}',
      useVariousArtistsTrackFileTemplate: true,
      variousArtistsTrackFileTemplate: '{trackNumber}. {artist} - {title}',
      multiDiscFolderTemplate: 'CD {discNumber}'
    },
    descriptions: {
      albumTemplate: DEFAULT_ALBUM_TEMPLATE,
      releaseTemplate: DEFAULT_RELEASE_TEMPLATE,
      transcodeTemplate: DEFAULT_TRANSCODE_TEMPLATE,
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
      deleteTemporaryFiles: false,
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

export function resetSection(cfg: Config, section: SectionID): Config {
  const def = defaultConfig()
  const next = structuredClone(cfg)
  switch (section) {
    case 'appearance':
      next.appearance = def.appearance
      break
    case 'directories':
      next.directories = { ...def.directories, workspace: cfg.directories.workspace }
      break
    case 'tools':
      next.tools = def.tools
      break
    case 'trackers':
      next.trackers = def.trackers
      break
    case 'metadataProviders':
      next.metadataProviders = def.metadataProviders
      break
    case 'imageHosts':
      next.imageHosts = def.imageHosts
      break
    case 'torrentClient':
      next.torrentClient = def.torrentClient
      break
    case 'transfer':
      next.transfer = def.transfer
      break
    case 'naming':
      next.naming = def.naming
      break
    case 'descriptions':
      next.descriptions = def.descriptions
      break
    case 'spectral':
      next.spectral = def.spectral
      break
    case 'cleanup':
      next.cleanup = def.cleanup
      break
    case 'workflow':
      next.workflow = def.workflow
      break
  }
  return next
}
