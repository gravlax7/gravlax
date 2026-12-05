import type { ConfigSaveResult, IpcInvokeArgs, IpcInvokeChannel, IpcInvokeResult } from '@shared/ipc'
import type { Config } from '@shared/types/config'
import { parseIpcArguments } from '@shared/ipc'
import { hideSecrets, keepSecrets } from '@shared/config/secrets'
import type { HostDeps } from './backend'
import type { ConfigService } from './services/configService'
import type { PathPolicy } from './services/pathPolicy'
import type { UploadSession } from './services/uploadSession'
import type { UploadStatsService } from './services/uploadStatsService'
import type { TorrentExportService } from './services/torrentExportService'
import { runHealthcheck } from './services/healthcheck'
import { readSalmonImportSources } from './services/salmonImportService'
import { saveConfigWithWorkspaceChange } from './services/workspaceConfigService'
import { listFolder } from './services/fsList'
import type { ToolResolver } from './core/tools/binaries'
import { previewBbcode } from './core/tools/trackers/preview'
import { diagnosticLogPath, trackerDiagnosticReport } from './core/diagnosticLog'

export interface HandlerDeps {
  userDataPath: string
  configService: ConfigService
  uploadStatsService: UploadStatsService
  uploadSession: UploadSession
  toolResolver: ToolResolver
  torrentExport: TorrentExportService
  host: HostDeps
}

export type Handlers = {
  [C in IpcInvokeChannel]: (...args: IpcInvokeArgs<C>) => IpcInvokeResult<C> | Promise<IpcInvokeResult<C>>
}

/** Checks the arguments the UI sent, then runs the handler. */
export async function invokeHandler<C extends IpcInvokeChannel>(
  handlers: Handlers,
  channel: C,
  args: unknown[]
): Promise<IpcInvokeResult<C>> {
  const parsed = parseIpcArguments(channel, args)
  const handler = handlers[channel] as (...args: IpcInvokeArgs<C>) => IpcInvokeResult<C> | Promise<IpcInvokeResult<C>>
  return handler(...parsed)
}

export function createHandlers(deps: HandlerDeps): Handlers {
  const { configService: config, uploadSession: upload, uploadStatsService: stats, host } = deps
  // On the server the tool paths come from flags: show those, and never save others.
  const withHostTools = (cfg: Config): Config => (host.toolPaths ? { ...cfg, tools: host.toolPaths } : cfg)

  return {
    // Secrets only go one way: the UI gets them blank, and a blank one it sends back keeps its value.
    'config:load': async () => hideSecrets(withHostTools(await config.ensureLoaded())),
    'config:save': async (input, options) => {
      const current = config.get()
      const cfg = keepSecrets(input, current, options?.clearSecrets)
      const issue = await pathIssue(host.pathPolicy, current, cfg)
      if (issue) return issue
      return saveConfigWithWorkspaceChange(
        { userDataPath: deps.userDataPath, configService: config, uploadSession: upload },
        host.toolPaths ? { ...cfg, tools: current.tools } : cfg,
        options
      )
    },
    'config:resetSection': (section) => hideSecrets(withHostTools(config.reset(section))).config,
    'config:validate': (cfg) => config.validate(keepSecrets(cfg, config.get())),
    'config:readSalmonImportSources': (options) => readSalmonImportSources(options, host.pathPolicy.check),
    'stats:load': () => stats.get(),

    'upload:setCurrentStep': (index) => upload.setCurrentStep(index),
    'upload:setCurrentStepConfirmed': (index) => upload.setCurrentStep(index, true),
    'upload:listStartEntries': () => upload.listStartEntries(),
    'upload:startNew': async (path) => upload.startNew(await host.pathPolicy.check(path)),
    'upload:resume': async (workspacePath) => {
      await host.pathPolicy.check(workspacePath)
      return upload.resume(workspacePath)
    },
    'upload:selectSourceMedia': (media) => upload.selectSourceMedia(media),
    'upload:setLossyMaster': (value) => upload.setLossyMaster(value),
    'upload:setLossyComment': (value) => upload.setLossyComment(value),
    'upload:resolveMetadataUrl': (url) => upload.resolveMetadataUrl(url),
    'upload:selectMetadataMatch': (selection) => upload.selectMetadataMatch(selection),
    'upload:updateTagsProposed': (release) => upload.updateTagsProposed(release),
    'upload:setFilenameOverride': (id, value) => upload.setFilenameOverride(id, value),
    'upload:setPayloadNameOverride': (id, value) => upload.setPayloadNameOverride(id, value),
    'upload:setFolderNameOverride': (value) => upload.setFolderNameOverride(value),
    'upload:setRenameReleaseFolder': (value) => upload.setRenameReleaseFolder(value),
    'upload:setRenameTrackFiles': (value) => upload.setRenameTrackFiles(value),
    'upload:setStripEmbeddedCoverArt': (value) => upload.setStripEmbeddedCoverArt(value),
    'upload:applyTagsAndNames': (confirmed = false) => upload.applyTagsAndNames(confirmed),
    'upload:revertFiles': () => upload.revertFiles(),
    'upload:setTagsCursor': (cursor) => upload.setTagsCursor(cursor),
    'upload:setSpectralIds': (ids) => upload.setSpectralIds(ids),
    'upload:regenerateSpectrals': () => upload.regenerateSpectrals(),
    'upload:refreshFileChecks': () => upload.refreshFileChecks(),
    'upload:resolveStructureItems': (ids, action) => upload.resolveStructureItems(ids, action),
    'upload:repairFlacIntegrity': () => upload.repairFlacIntegrity(),
    'upload:refreshMetadata': () => upload.refreshMetadata(),
    'upload:refreshTags': () => upload.refreshTags(),
    'upload:setTranscodeSelection': (optionIds) => upload.setTranscodeSelection(optionIds),
    'upload:setTranscodeEssentialOnly': (essentialOnly) => upload.setTranscodeEssentialOnly(essentialOnly),
    'upload:refreshTranscode': () => upload.refreshTranscode(),
    'upload:runTranscode': () => upload.runTranscode(),
    'upload:ensureUploadReport': () => upload.ensureUploadReport(),
    'upload:updateUploadReport': (patch) => upload.updateUploadReport(patch),
    'upload:previewBbcode': ({ trackerId, source }) => {
      const cfg = config.get()
      upload.assertTrackerRequest(trackerId, cfg)
      return previewBbcode(cfg, trackerId, source, undefined, (id) => upload.assertTrackerRequest(id, cfg))
    },
    'upload:searchTrackerGroups': async (options) => upload.searchTrackerGroups(options ?? {}),
    'upload:fetchTorrentGroup': (trackerId, groupId) => upload.fetchTorrentGroup(trackerId, groupId),
    'upload:resolveTorrentGroupId': (trackerId, torrentId) => upload.resolveTorrentGroupId(trackerId, torrentId),
    'upload:submitUpload': () => upload.submitUpload(),
    'upload:startSeed': () => upload.startSeed(),
    'upload:saveTorrent': (submissionId) => deps.torrentExport.saveOne(submissionId),
    'upload:saveTorrents': () => deps.torrentExport.saveAll(),
    'upload:finish': () => upload.finish(),
    'upload:getState': () => upload.getState(),
    'upload:listSpectrals': () => upload.listSpectrals(),
    'upload:cancel': () => upload.cancelAll(),

    'workspace:info': () => upload.workspaceInfo(),
    'workspace:clear': () => upload.clearCache(),
    'dialog:pickDirectory': () => host.pickDirectory('any'),
    'dialog:pickFile': (options) => host.pickFile(options),
    'shell:revealPath': (path) => host.revealPath(path),
    'shell:openPath': (path) => host.openPath(path),
    'fs:list': (options) => listFolder(host.pathPolicy, options),

    'health:refresh': (source) =>
      runHealthcheck(config.get(), deps.toolResolver, source ?? 'manual', (result) => {
        host.send('health:updated', result)
      }),
    'diagnostics:report': () => trackerDiagnosticReport(),
    'diagnostics:logPath': () => diagnosticLogPath(),
    'updates:check': () => host.checkForUpdates()
  }
}

const PATH_FIELDS = [
  ['directories', 'source'],
  ['directories', 'torrents'],
  ['directories', 'seeding'],
  ['directories', 'workspace'],
  ['cleanup', 'archiveDirectory'],
  ['transfer', 'privateKeyPath']
] as const

/** Checks each path field the save changes, so narrower roots don't block saving the rest. */
async function pathIssue(policy: PathPolicy, current: Config, next: Config): Promise<ConfigSaveResult | null> {
  for (const [section, field] of PATH_FIELDS) {
    const value = (next[section] as unknown as Record<string, string>)[field]?.trim()
    if (!value || value === (current[section] as unknown as Record<string, string>)[field]) continue
    try {
      await policy.check(value)
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      return { ok: false, reason: 'validation', issues: [{ section, field, message }] }
    }
  }
  return null
}
