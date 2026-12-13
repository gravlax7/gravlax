import { ipcMain } from 'electron'
import type { IpcEventChannel, IpcEventMap, IpcInvokeArgs, IpcInvokeChannel, IpcInvokeResult } from '@shared/ipc'
import { parseIpcArguments } from '@shared/ipc'
import type { ConfigService } from './services/configService'
import type { UploadSession } from './services/uploadSession'
import type { UploadStatsService } from './services/uploadStatsService'
import { runHealthcheck } from './services/healthcheck'
import { readSalmonImportSources } from './services/salmonImportService'
import type { ToolResolver } from './core/tools/binaries'
import { previewBbcode } from './core/tools/trackers/preview'
import { testTrackerConnection } from './core/tools/trackers/health'
import { testImageHostConnection } from './core/tools/imagehosts/health'
import { testQBittorrentConnection } from './core/tools/torrentClient'
import { testSeedboxConnection } from './core/tools/transfer'
import { saveConfigWithWorkspaceChange } from './services/workspaceConfigService'

export interface IpcDeps {
  userDataPath: string
  configService: ConfigService
  uploadStatsService: UploadStatsService
  uploadSession: UploadSession
  toolResolver: ToolResolver
  saveTorrent: (submissionId: string) => Promise<IpcInvokeResult<'upload:saveTorrent'>>
  saveTorrents: () => Promise<IpcInvokeResult<'upload:saveTorrents'>>
  pickDirectory: () => Promise<string | null>
  pickFile: (options?: { filters?: Array<{ name: string; extensions: string[] }> }) => Promise<string | null>
  revealPath: (path: string) => Promise<void>
  openPath: (path: string) => Promise<void>
  openExternal: (url: string) => Promise<void>
  writeClipboardText: (text: string) => void
  diagnosticReport: () => string
  revealDiagnosticLog: () => Promise<void>
  checkForUpdates: () => Promise<IpcInvokeResult<'updates:check'>>
  send: <C extends IpcEventChannel>(channel: C, payload: IpcEventMap[C]) => void
}

type IpcHandler<C extends IpcInvokeChannel> = (
  ...args: IpcInvokeArgs<C>
) => IpcInvokeResult<C> | Promise<IpcInvokeResult<C>>

function handle<C extends IpcInvokeChannel>(channel: C, handler: IpcHandler<C>): void {
  ipcMain.handle(channel, async (_event, ...args: unknown[]) => {
    const parsed = parseIpcArguments(channel, args)
    return handler(...parsed)
  })
}

export function registerIpc(deps: IpcDeps): void {
  const { configService: config, uploadSession: upload, uploadStatsService: stats } = deps

  handle('config:load', () => config.ensureLoaded())
  handle('config:save', (cfg, options) =>
    saveConfigWithWorkspaceChange(
      {
        userDataPath: deps.userDataPath,
        configService: config,
        uploadSession: upload
      },
      cfg,
      options
    )
  )
  handle('config:resetSection', (section) => config.reset(section))
  handle('config:validate', (cfg) => config.validate(cfg))
  handle('config:testTorrentClient', (torrentClient) => testQBittorrentConnection(torrentClient))
  handle('config:testSeedbox', (transfer) => testSeedboxConnection(transfer))
  handle('config:testTracker', (trackerId, trackerCfg) =>
    testTrackerConnection(trackerId, trackerCfg)
  )
  handle('config:testImageHost', (hostId, apiKey) => testImageHostConnection(hostId, apiKey))
  handle('config:readSalmonImportSources', (options) => readSalmonImportSources(options))
  handle('stats:load', () => stats.get())

  handle('upload:setCurrentStep', (index) => upload.setCurrentStep(index))
  handle('upload:setCurrentStepConfirmed', (index) => upload.setCurrentStep(index, true))
  handle('upload:listStartEntries', () => upload.listStartEntries())
  handle('upload:startNew', (path) => upload.startNew(path))
  handle('upload:resume', (workspacePath) => upload.resume(workspacePath))
  handle('upload:removeResume', (workspacePath) => upload.removeResume(workspacePath))
  handle('upload:selectSourceMedia', (media) => upload.selectSourceMedia(media))
  handle('upload:setLossyMaster', (value) => upload.setLossyMaster(value))
  handle('upload:setLossyComment', (value) => upload.setLossyComment(value))
  handle('upload:resolveMetadataUrl', (url) => upload.resolveMetadataUrl(url))
  handle('upload:selectMetadataMatch', (selection) => upload.selectMetadataMatch(selection))
  handle('upload:updateTagsProposed', (release) => upload.updateTagsProposed(release))
  handle('upload:setFilenameOverride', (id, value) => upload.setFilenameOverride(id, value))
  handle('upload:setPayloadNameOverride', (id, value) => upload.setPayloadNameOverride(id, value))
  handle('upload:setFolderNameOverride', (value) => upload.setFolderNameOverride(value))
  handle('upload:setRenameReleaseFolder', (value) => upload.setRenameReleaseFolder(value))
  handle('upload:setRenameTrackFiles', (value) => upload.setRenameTrackFiles(value))
  handle('upload:setStripEmbeddedCoverArt', (value) => upload.setStripEmbeddedCoverArt(value))
  handle('upload:applyTagsAndNames', (confirmed = false) => upload.applyTagsAndNames(confirmed))
  handle('upload:revertFiles', () => upload.revertFiles())
  handle('upload:setTagsCursor', (cursor) => upload.setTagsCursor(cursor))
  handle('upload:setSpectralIds', (ids) => upload.setSpectralIds(ids))
  handle('upload:regenerateSpectrals', () => upload.regenerateSpectrals())
  handle('upload:refreshFileChecks', () => upload.refreshFileChecks())
  handle('upload:resolveStructureItems', (ids, action) => upload.resolveStructureItems(ids, action))
  handle('upload:repairFlacIntegrity', () => upload.repairFlacIntegrity())
  handle('upload:refreshMetadata', () => upload.refreshMetadata())
  handle('upload:refreshTags', () => upload.refreshTags())
  handle('upload:setTranscodeSelection', (optionIds) => upload.setTranscodeSelection(optionIds))
  handle('upload:setTranscodeFolderNameOverride', (optionId, value) =>
    upload.setTranscodeFolderNameOverride(optionId, value)
  )
  handle('upload:setTranscodeEssentialOnly', (essentialOnly) => upload.setTranscodeEssentialOnly(essentialOnly))
  handle('upload:refreshTranscode', () => upload.refreshTranscode())
  handle('upload:runTranscode', () => upload.runTranscode())
  handle('upload:ensureUploadReport', () => upload.ensureUploadReport())
  handle('upload:updateUploadReport', (patch) => upload.updateUploadReport(patch))
  handle('upload:previewBbcode', ({ trackerId, source }) => {
    const cfg = config.get()
    upload.assertTrackerRequest(trackerId, cfg)
    return previewBbcode(cfg, trackerId, source, undefined, (id) => upload.assertTrackerRequest(id, cfg))
  })
  handle('upload:searchTrackerGroups', async (options) => upload.searchTrackerGroups(options ?? {}))
  handle('upload:fetchTorrentGroup', (trackerId, groupId) => upload.fetchTorrentGroup(trackerId, groupId))
  handle('upload:resolveTorrentGroupId', (trackerId, torrentId) => upload.resolveTorrentGroupId(trackerId, torrentId))
  handle('upload:submitUpload', () => upload.submitUpload())
  handle('upload:startSeed', () => upload.startSeed())
  handle('upload:saveTorrent', (submissionId) => deps.saveTorrent(submissionId))
  handle('upload:saveTorrents', () => deps.saveTorrents())
  handle('upload:finish', () => upload.finish())
  handle('upload:getState', () => upload.getState())
  handle('upload:listSpectrals', () => upload.listSpectrals())
  handle('upload:cancel', () => upload.cancelAll())

  handle('workspace:info', () => upload.workspaceInfo())
  handle('workspace:clear', () => upload.clearCache())
  handle('dialog:pickDirectory', () => deps.pickDirectory())
  handle('dialog:pickFile', (options) => deps.pickFile(options))
  handle('shell:revealPath', (path) => deps.revealPath(path))
  handle('shell:openPath', (path) => deps.openPath(path))
  handle('shell:openExternal', (url) => deps.openExternal(url))
  handle('clipboard:writeText', (text) => deps.writeClipboardText(text))

  handle('health:refresh', (source) =>
    runHealthcheck(config.get(), deps.toolResolver, source ?? 'manual', (result) => {
      deps.send('health:updated', result)
    })
  )
  handle('diagnostics:report', () => deps.diagnosticReport())
  handle('diagnostics:revealLogs', () => deps.revealDiagnosticLog())
  handle('updates:check', () => deps.checkForUpdates())
}
