import { z } from 'zod'
import {
  CONFIG_SECTION_IDS,
  type Config,
  type ImageHostsConfig,
  type NotifyPayload,
  type SectionID,
  type TorrentClientConfig,
  type TrackerConfig,
  type TransferConfig,
  type ValidationIssue
} from './types/config'
import { THEME_PREFERENCES } from './theme'
import { TORRENT_PIECE_SIZES } from './upload/pieceSize'
import { UPLOAD_TRACKER_IDS } from './trackers'
import { SOURCE_MEDIA_OPTIONS } from './upload/sourceMedia'
import type { UploadStats } from './types/stats'
import type { SalmonImportInput } from './config/salmonImport'
import type { CurrentDescriptionSamples } from './upload/releaseDescription'
import type { UpdateCheckResult } from './types/update'
import type {
  HealthResult,
  MetadataSelection,
  MetadataUrlResolution,
  Release,
  SourceMedia,
  TrackerGroupDetail,
  UploadFlowStateJSON,
  UploadStartEntries,
  UploadSnapshot,
  TorrentExportResult,
  UploadTrackerId
} from './types/upload'
import { WORKFLOW_STEPS } from './upload/workflow'

export type StepChangeResult =
  | { ok: true }
  | { ok: false; error: string; needsConfirmation?: boolean }

export interface WorkspaceChange {
  from: string
  to: string
  bytes: number
}

export interface WorkspaceInfo {
  defaultPath: string
  effectivePath: string
  size: number
  available: boolean
  error?: string
}

export type ConfigSaveResult =
  | { ok: true }
  | { ok: false; reason: 'validation'; issues: ValidationIssue[] }
  | { ok: false; reason: 'workspace-reset-required'; change: WorkspaceChange }

export interface ConfigSaveOptions {
  confirmWorkspaceChange?: Pick<WorkspaceChange, 'from' | 'to'>
}

export type ConnectionTestResult =
  | { ok: true; detail: string }
  | { ok: false; error: string }

export interface IpcInvokeMap {
  'config:load': { args: []; result: Config }
  'config:save': { args: [Config, ConfigSaveOptions?]; result: ConfigSaveResult }
  'config:resetSection': { args: [SectionID]; result: Config }
  'config:validate': { args: [Config]; result: ValidationIssue[] }
  'config:testTorrentClient': {
    args: [TorrentClientConfig]
    result: { ok: true; version: string } | { ok: false; error: string }
  }
  'config:testSeedbox': {
    args: [TransferConfig]
    result: ConnectionTestResult
  }
  'config:testTracker': {
    args: [UploadTrackerId, TrackerConfig]
    result: ConnectionTestResult
  }
  'config:testImageHost': {
    args: [keyof ImageHostsConfig, string]
    result: ConnectionTestResult
  }
  'config:readSalmonImportSources': {
    args: [{ tomlPath: string; rcloneConfPath?: string }]
    result: { ok: true; input: SalmonImportInput } | { ok: false; error: string }
  }
  'config:currentDescriptionSample': { args: []; result: CurrentDescriptionSamples | null }
  'stats:load': { args: []; result: UploadStats }
  'upload:getState': { args: []; result: UploadFlowStateJSON }
  'upload:setCurrentStep': { args: [number]; result: StepChangeResult }
  'upload:setCurrentStepConfirmed': { args: [number]; result: StepChangeResult }
  'upload:listStartEntries': { args: []; result: UploadStartEntries }
  'upload:startNew': { args: [string]; result: void }
  'upload:resume': { args: [string]; result: void }
  'upload:removeResume': { args: [string]; result: void }
  'upload:selectSourceMedia': { args: [SourceMedia]; result: void }
  'upload:setLossyMaster': { args: [boolean]; result: void }
  'upload:setLossyComment': { args: [string]; result: void }
  'upload:resolveMetadataUrl': { args: [string]; result: MetadataUrlResolution }
  'upload:selectMetadataMatch': { args: [MetadataSelection | null]; result: void }
  'upload:updateTagsProposed': { args: [Release]; result: void }
  'upload:setFilenameOverride': { args: [string, string?]; result: void }
  'upload:setPayloadNameOverride': { args: [string, string?]; result: void }
  'upload:setFolderNameOverride': { args: [string?]; result: void }
  'upload:setRenameReleaseFolder': { args: [boolean]; result: void }
  'upload:setRenameTrackFiles': { args: [boolean]; result: void }
  'upload:setStripEmbeddedCoverArt': { args: [boolean]; result: void }
  'upload:applyTagsAndNames': { args: [boolean?]; result: StepChangeResult }
  'upload:revertFiles': { args: []; result: { ok: true } | { ok: false; error: string } }
  'upload:setTagsCursor': { args: [number]; result: void }
  'upload:setSpectralIds': { args: [number[]]; result: void }
  'upload:regenerateSpectrals': { args: []; result: void }
  'upload:refreshFileChecks': { args: []; result: void }
  'upload:resolveStructureItems': {
    args: [string[], 'keep' | 'quarantine' | 'restore']
    result: { ok: true } | { ok: false; error: string }
  }
  'upload:repairFlacIntegrity': { args: []; result: void }
  'upload:refreshMetadata': { args: []; result: void }
  'upload:refreshTags': { args: []; result: void }
  'upload:setTranscodeSelection': { args: [string[]]; result: void }
  'upload:setTranscodeFolderNameOverride': { args: [string, string?]; result: void }
  'upload:setTranscodeEssentialOnly': { args: [boolean]; result: void }
  'upload:refreshTranscode': { args: []; result: void }
  'upload:runTranscode': { args: []; result: void }
  'upload:ensureUploadReport': { args: []; result: void }
  'upload:updateUploadReport': { args: [Partial<UploadSnapshot>]; result: void }
  'upload:searchTrackerGroups': { args: [{ force?: boolean }?]; result: void }
  'upload:fetchTorrentGroup': { args: [UploadTrackerId, number]; result: TrackerGroupDetail }
  'upload:resolveTorrentGroupId': { args: [UploadTrackerId, number]; result: number | null }
  'upload:submitUpload': { args: []; result: { ok: true } | { ok: false; error: string } }
  'upload:startSeed': { args: []; result: void }
  'upload:saveTorrent': { args: [string]; result: TorrentExportResult }
  'upload:saveTorrents': { args: []; result: TorrentExportResult }
  'upload:finish': { args: []; result: { ok: true } | { ok: false; error: string } }
  'upload:listSpectrals': { args: []; result: Array<{ full: string; zoom: string; index: number; filename: string }> }
  'upload:cancel': { args: []; result: void }
  'workspace:info': { args: []; result: WorkspaceInfo }
  'workspace:clear': { args: []; result: void }
  'dialog:pickDirectory': { args: []; result: string | null }
  'dialog:pickFile': { args: [{ filters?: Array<{ name: string; extensions: string[] }> }?]; result: string | null }
  'shell:revealPath': { args: [string]; result: void }
  'shell:openPath': { args: [string]; result: void }
  'shell:openExternal': { args: [string]; result: void }
  'clipboard:writeText': { args: [string]; result: void }
  'health:refresh': {
    args: [('startup' | 'settings-save' | 'manual')?]
    result: HealthResult
  }
  'diagnostics:report': { args: []; result: string }
  'diagnostics:revealLogs': { args: []; result: void }
  'updates:check': { args: []; result: UpdateCheckResult }
}

export interface IpcEventMap {
  'upload:state': UploadFlowStateJSON
  'upload:notify': NotifyPayload
  'stats:changed': UploadStats
  'health:updated': HealthResult
}

export type IpcInvokeChannel = keyof IpcInvokeMap
export type IpcInvokeArgs<C extends IpcInvokeChannel> = IpcInvokeMap[C]['args']
export type IpcInvokeResult<C extends IpcInvokeChannel> = IpcInvokeMap[C]['result']
export type IpcEventChannel = keyof IpcEventMap

const objectInput = <T>(): z.ZodType<T> =>
  z.looseObject({}).refine((value) => value !== null) as unknown as z.ZodType<T>

const noArgs = z.tuple([])
const trackerID = z.enum(UPLOAD_TRACKER_IDS)
const stepIndex = z.number().int().min(0).max(WORKFLOW_STEPS.length - 1)
const optionalOneArgument = <T>(schema: z.ZodType<T>): z.ZodType<[T?]> =>
  z.union([z.tuple([]), z.tuple([schema.optional()])]) as unknown as z.ZodType<[T?]>
const sectionID = z.enum(CONFIG_SECTION_IDS)
const trackerConfig: z.ZodType<TrackerConfig> = z.object({
  enabled: z.boolean(),
  siteUrl: z.string(),
  announceUrl: z.string(),
  apiKey: z.string(),
  sessionCookie: z.string(),
  coverImageHost: z.string()
})
const imageHostID = z.enum(['thesungod', 'imgbb', 'catbox', 'ptscreens'])
const transferConfig: z.ZodType<TransferConfig> = z.object({
  enabled: z.boolean(),
  host: z.string(),
  port: z.number(),
  username: z.string(),
  password: z.string(),
  useAgent: z.boolean().default(false),
  privateKeyPath: z.string(),
  remotePath: z.string()
})
const torrentClientConfig: z.ZodType<TorrentClientConfig> = z.object({
  enabled: z.boolean(),
  url: z.string(),
  allowInsecureHTTP: z.boolean(),
  useApiKey: z.boolean(),
  apiKey: z.string(),
  username: z.string(),
  password: z.string(),
  basicAuthUsername: z.string(),
  basicAuthPassword: z.string(),
  category: z.string(),
  useAutoTMM: z.boolean(),
  savePath: z.string(),
  startPaused: z.boolean()
})
const configInput: z.ZodType<Config> = z.object({
  appearance: z.object({
    theme: z.enum(THEME_PREFERENCES)
  }),
  directories: z.object({
    source: z.string(),
    torrents: z.string(),
    seeding: z.string(),
    workspace: z.string()
  }),
  tools: z.object({
    sox: z.string(),
    flac: z.string(),
    metaflac: z.string(),
    lame: z.string()
  }),
  trackers: z.object({ redacted: trackerConfig, orpheus: trackerConfig }),
  metadataProviders: z.object({
    musicBrainz: z.object({ enabled: z.boolean() }),
    deezer: z.object({ enabled: z.boolean() }),
    bandcamp: z.object({ enabled: z.boolean() }),
    discogs: z.object({ enabled: z.boolean(), token: z.string() }),
    requestTimeoutSeconds: z.number()
  }),
  imageHosts: z.object({
    thesungod: z.object({ enabled: z.boolean(), apiKey: z.string() }),
    imgbb: z.object({ enabled: z.boolean(), apiKey: z.string() }),
    catbox: z.object({ enabled: z.boolean() }),
    ptscreens: z.object({ enabled: z.boolean(), apiKey: z.string() })
  }),
  torrentClient: torrentClientConfig,
  transfer: transferConfig,
  naming: z.object({
    releaseFolderTemplate: z.string(),
    trackFileTemplate: z.string(),
    useVariousArtistsTrackFileTemplate: z.boolean(),
    variousArtistsTrackFileTemplate: z.string(),
    multiDiscFolderTemplate: z.string()
  }),
  descriptions: z.object({
    albumTemplate: z.string(),
    releaseTemplate: z.string(),
    transcodeTemplate: z.string(),
    includeFooter: z.boolean()
  }),
  spectral: z.object({
    imageHost: z.string(),
    defaultSpectralIds: z.string(),
    defaultSpectralIdsForLossyMasters: z.string()
  }),
  cleanup: z.object({
    archiveDirectory: z.string(),
    deleteOriginalFolder: z.boolean(),
    deleteTemporaryFiles: z.boolean(),
    deleteSpectralsAfterUpload: z.boolean()
  }),
  workflow: z.object({
    confirmBeforeWrites: z.boolean(),
    useUpcAsCatNo: z.boolean(),
    autoRepairFlacIntegrity: z.boolean(),
    keepExistingTagsByDefault: z.boolean(),
    openGroupsAfterUpload: z.boolean(),
    skipTranscode: z.boolean(),
    torrentPieceSize: z.enum(TORRENT_PIECE_SIZES)
  })
})

/** Runtime validation for values crossing Electron's process boundary. */
export const IPC_ARGUMENT_SCHEMAS: {
  [C in IpcInvokeChannel]: z.ZodType<IpcInvokeArgs<C>>
} = {
  'config:load': noArgs,
  'config:save': z.union([
    z.tuple([configInput]),
    z.tuple([
      configInput,
      z.object({
        confirmWorkspaceChange: z
          .object({ from: z.string().min(1), to: z.string().min(1) })
          .optional()
      })
    ])
  ]) as z.ZodType<IpcInvokeArgs<'config:save'>>,
  'config:resetSection': z.tuple([sectionID]),
  'config:validate': z.tuple([configInput]),
  'config:testTorrentClient': z.tuple([torrentClientConfig]),
  'config:testSeedbox': z.tuple([transferConfig]),
  'config:testTracker': z.tuple([trackerID, trackerConfig]),
  'config:testImageHost': z.tuple([imageHostID, z.string()]),
  'config:readSalmonImportSources': z.tuple([
    z.object({ tomlPath: z.string().min(1), rcloneConfPath: z.string().optional() })
  ]),
  'config:currentDescriptionSample': noArgs,
  'stats:load': noArgs,
  'upload:getState': noArgs,
  'upload:setCurrentStep': z.tuple([stepIndex]),
  'upload:setCurrentStepConfirmed': z.tuple([stepIndex]),
  'upload:listStartEntries': noArgs,
  'upload:startNew': z.tuple([z.string().min(1)]),
  'upload:resume': z.tuple([z.string().min(1)]),
  'upload:removeResume': z.tuple([z.string().min(1)]),
  'upload:selectSourceMedia': z.tuple([z.enum(SOURCE_MEDIA_OPTIONS)]),
  'upload:setLossyMaster': z.tuple([z.boolean()]),
  'upload:setLossyComment': z.tuple([z.string()]),
  'upload:resolveMetadataUrl': z.tuple([z.string().min(1)]),
  'upload:selectMetadataMatch': z.tuple([objectInput<MetadataSelection>().nullable()]),
  'upload:updateTagsProposed': z.tuple([objectInput<Release>()]),
  'upload:setFilenameOverride': z.tuple([z.string().min(1), z.string().optional()]),
  'upload:setPayloadNameOverride': z.tuple([z.string().min(1), z.string().optional()]),
  'upload:setFolderNameOverride': optionalOneArgument(z.string()),
  'upload:setRenameReleaseFolder': z.tuple([z.boolean()]),
  'upload:setRenameTrackFiles': z.tuple([z.boolean()]),
  'upload:setStripEmbeddedCoverArt': z.tuple([z.boolean()]),
  'upload:applyTagsAndNames': optionalOneArgument(z.boolean()),
  'upload:revertFiles': noArgs,
  'upload:setTagsCursor': z.tuple([z.number().int().min(0)]),
  'upload:setSpectralIds': z.tuple([z.array(z.number().int().positive())]),
  'upload:regenerateSpectrals': noArgs,
  'upload:refreshFileChecks': noArgs,
  'upload:resolveStructureItems': z.tuple([
    z.array(z.string().min(1)).min(1),
    z.enum(['keep', 'quarantine', 'restore'])
  ]),
  'upload:repairFlacIntegrity': noArgs,
  'upload:refreshMetadata': noArgs,
  'upload:refreshTags': noArgs,
  'upload:setTranscodeSelection': z.tuple([z.array(z.string().min(1))]),
  'upload:setTranscodeFolderNameOverride': z.tuple([z.string().min(1), z.string().optional()]),
  'upload:setTranscodeEssentialOnly': z.tuple([z.boolean()]),
  'upload:refreshTranscode': noArgs,
  'upload:runTranscode': noArgs,
  'upload:ensureUploadReport': noArgs,
  'upload:updateUploadReport': z.tuple([objectInput<Partial<UploadSnapshot>>()]),
  'upload:searchTrackerGroups': optionalOneArgument(z.object({ force: z.boolean().optional() })),
  'upload:fetchTorrentGroup': z.tuple([trackerID, z.number().int().positive()]),
  'upload:resolveTorrentGroupId': z.tuple([trackerID, z.number().int().positive()]),
  'upload:submitUpload': noArgs,
  'upload:startSeed': noArgs,
  'upload:saveTorrent': z.tuple([z.string().min(1)]),
  'upload:saveTorrents': noArgs,
  'upload:finish': noArgs,
  'upload:listSpectrals': noArgs,
  'upload:cancel': noArgs,
  'workspace:info': noArgs,
  'workspace:clear': noArgs,
  'dialog:pickDirectory': noArgs,
  'dialog:pickFile': optionalOneArgument(z.object({ filters: z.array(z.object({ name: z.string(), extensions: z.array(z.string()) })).optional() })),
  'shell:revealPath': z.tuple([z.string().min(1)]),
  'shell:openPath': z.tuple([z.string().min(1)]),
  'shell:openExternal': z.tuple([z.url()]),
  'clipboard:writeText': z.tuple([z.string().min(1)]),
  'health:refresh': optionalOneArgument(z.enum(['startup', 'settings-save', 'manual'])),
  'diagnostics:report': noArgs,
  'diagnostics:revealLogs': noArgs,
  'updates:check': noArgs
}

export function parseIpcArguments<C extends IpcInvokeChannel>(
  channel: C,
  args: unknown[]
): IpcInvokeArgs<C> {
  return IPC_ARGUMENT_SCHEMAS[channel].parse(args)
}
