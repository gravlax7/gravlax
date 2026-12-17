import type { UploadTrackerId } from '../trackers'
import type { ThemePreference } from '../theme'
import type { TorrentPieceSize } from '../upload/pieceSize'

export type { ThemePreference } from '../theme'

export const CONFIG_SECTION_IDS = [
  'appearance',
  'directories',
  'tools',
  'trackers',
  'metadataProviders',
  'imageHosts',
  'torrentClient',
  'transfer',
  'naming',
  'descriptions',
  'spectral',
  'cleanup',
  'workflow'
] as const satisfies readonly (keyof Config)[]

export type SectionID = (typeof CONFIG_SECTION_IDS)[number]

export const COVER_IMAGE_HOST_IDS = ['thesungod', 'imgbb', 'catbox', 'ptscreens', 'redacted'] as const

export type CoverImageHostId = (typeof COVER_IMAGE_HOST_IDS)[number]

export type FieldType =
  | 'bool'
  | 'string'
  | 'number'
  | 'enum'
  | 'path'
  | 'file'
  | 'url'
  | 'host'
  | 'separator'

export interface Config {
  appearance: AppearanceConfig
  directories: DirectoriesConfig
  tools: ToolsConfig
  trackers: TrackersConfig
  metadataProviders: MetadataProvidersConfig
  imageHosts: ImageHostsConfig
  torrentClient: TorrentClientConfig
  transfer: TransferConfig
  naming: NamingConfig
  descriptions: DescriptionsConfig
  spectral: SpectralConfig
  cleanup: CleanupConfig
  workflow: WorkflowConfig
}

export interface AppearanceConfig {
  theme: ThemePreference
}

export interface DirectoriesConfig {
  source: string
  torrents: string
  /** Where releases are placed for a local torrent client when there is no seedbox. */
  seeding: string
  /** Empty uses the workspace inside Electron's user-data directory. */
  workspace: string
}

export interface ToolsConfig {
  sox: string
  flac: string
  metaflac: string
  lame: string
}

export type TrackersConfig = Record<UploadTrackerId, TrackerConfig>

export interface TrackerConfig {
  enabled: boolean
  siteUrl: string
  announceUrl: string
  apiKey: string
  sessionCookie: string
  coverImageHost: string
}

export interface MetadataProvidersConfig {
  musicBrainz: MetadataProviderConfig
  deezer: MetadataProviderConfig
  bandcamp: MetadataProviderConfig
  discogs: DiscogsMetadataProviderConfig
  requestTimeoutSeconds: number
}

export interface MetadataProviderConfig {
  enabled: boolean
}

export interface DiscogsMetadataProviderConfig extends MetadataProviderConfig {
  token: string
}

export interface ImageHostsConfig {
  thesungod: ImageHostAPIKeyConfig
  imgbb: ImageHostAPIKeyConfig
  catbox: ImageHostToggleConfig
  ptscreens: ImageHostAPIKeyConfig
}

export interface ImageHostAPIKeyConfig {
  enabled: boolean
  apiKey: string
}

export interface ImageHostToggleConfig {
  enabled: boolean
}

export interface TorrentClientConfig {
  enabled: boolean
  url: string
  /** Allow plain HTTP when the WebUI URL uses a private LAN IP address. */
  allowInsecureHTTP: boolean
  useApiKey: boolean
  apiKey: string
  username: string
  password: string
  /** HTTP basic auth in front of the WebUI (some seedboxes). Empty username turns it off; ignored when useApiKey is true. */
  basicAuthUsername: string
  basicAuthPassword: string
  category: string
  /**
   * When true qBittorrent decides the location from the category and `savePath`
   * is unused. When false gravlax pins the location explicitly.
   */
  useAutoTMM: boolean
  /**
   * Where qBittorrent looks for the release data. Empty falls back to the
   * seedbox `remotePath`, which is correct whenever the client sees the same
   * filesystem the upload landed on.
   */
  savePath: string
  startPaused: boolean
}

export interface TransferConfig {
  enabled: boolean
  host: string
  port: number
  username: string
  password: string
  useAgent: boolean
  privateKeyPath: string
  remotePath: string
}

export interface NamingConfig {
  releaseFolderTemplate: string
  trackFileTemplate: string
  useVariousArtistsTrackFileTemplate: boolean
  variousArtistsTrackFileTemplate: string
  multiDiscFolderTemplate: string
}

export interface DescriptionsConfig {
  albumTemplate: string
  releaseTemplate: string
  transcodeTemplate: string
  includeFooter: boolean
}

export interface SpectralConfig {
  imageHost: string
  defaultSpectralIds: string
  defaultSpectralIdsForLossyMasters: string
}

export interface CleanupConfig {
  archiveDirectory: string
  deleteOriginalFolder: boolean
  deleteTemporaryFiles: boolean
  deleteSpectralsAfterUpload: boolean
}

export interface WorkflowConfig {
  confirmBeforeWrites: boolean
  useUpcAsCatNo: boolean
  autoRepairFlacIntegrity: boolean
  keepExistingTagsByDefault: boolean
  openGroupsAfterUpload: boolean
  skipTranscode: boolean
  torrentPieceSize: TorrentPieceSize
}

export interface ValidationIssue {
  section: SectionID
  field: string
  message: string
}

export interface FieldMetadata {
  name: string
  label: string
  description?: string
  help?: string
  placeholder?: string
  type: FieldType
  sensitive?: boolean
  options?: string[]
}

export interface SectionMetadata {
  id: SectionID
  title: string
  description?: string
  fields: FieldMetadata[]
}

export type NotifyLevel = 'info' | 'warning' | 'error' | 'success'

export interface NotifyPayload {
  level: NotifyLevel
  message: string
  durationMs?: number
}
