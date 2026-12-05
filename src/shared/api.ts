import type {
  IpcEventChannel,
  IpcEventMap,
  IpcInvokeArgs,
  IpcInvokeChannel,
  IpcInvokeResult
} from './ipc'

/** The operating systems the UI cares about: the same names as Node's `process.platform`. */
export type Platform = 'darwin' | 'win32' | 'linux' | (string & {})

/** How the UI reaches the backend: Electron IPC on the desktop, HTTP in a browser. */
export interface Transport {
  invoke<C extends IpcInvokeChannel>(channel: C, args: IpcInvokeArgs<C>): Promise<IpcInvokeResult<C>>
  on<C extends IpcEventChannel>(channel: C, callback: (payload: IpcEventMap[C]) => void): () => void
  host: 'desktop' | 'web'
  platform: Platform
}

export function createApi(transport: Transport, files?: { getPathForFile: (file: File) => string }) {
  const invoke = <C extends IpcInvokeChannel>(channel: C, ...args: IpcInvokeArgs<C>) =>
    transport.invoke(channel, args)
  const on = transport.on

  return {
    config: {
      load: () => invoke('config:load'),
      save: (cfg: IpcInvokeArgs<'config:save'>[0], options?: IpcInvokeArgs<'config:save'>[1]) =>
        options ? invoke('config:save', cfg, options) : invoke('config:save', cfg),
      resetSection: (section: IpcInvokeArgs<'config:resetSection'>[0]) => invoke('config:resetSection', section),
      validate: (cfg: IpcInvokeArgs<'config:validate'>[0]) => invoke('config:validate', cfg),
      readSalmonImportSources: (options: IpcInvokeArgs<'config:readSalmonImportSources'>[0]) =>
        invoke('config:readSalmonImportSources', options)
    },
    stats: {
      load: () => invoke('stats:load'),
      onChange: (callback: (stats: IpcEventMap['stats:changed']) => void) => on('stats:changed', callback)
    },
    upload: {
      getState: () => invoke('upload:getState'),
      setCurrentStep: (index: number) => invoke('upload:setCurrentStep', index),
      setCurrentStepConfirmed: (index: number) => invoke('upload:setCurrentStepConfirmed', index),
      listStartEntries: () => invoke('upload:listStartEntries'),
      startNew: (path: string) => invoke('upload:startNew', path),
      resume: (workspacePath: string) => invoke('upload:resume', workspacePath),
      selectSourceMedia: (media: IpcInvokeArgs<'upload:selectSourceMedia'>[0]) =>
        invoke('upload:selectSourceMedia', media),
      setLossyMaster: (value: boolean) => invoke('upload:setLossyMaster', value),
      setLossyComment: (value: string) => invoke('upload:setLossyComment', value),
      resolveMetadataUrl: (url: string) => invoke('upload:resolveMetadataUrl', url),
      selectMetadataMatch: (selection: IpcInvokeArgs<'upload:selectMetadataMatch'>[0]) =>
        invoke('upload:selectMetadataMatch', selection),
      updateTagsProposed: (release: IpcInvokeArgs<'upload:updateTagsProposed'>[0]) =>
        invoke('upload:updateTagsProposed', release),
      setFilenameOverride: (id: string, value?: string) => invoke('upload:setFilenameOverride', id, value),
      setPayloadNameOverride: (id: string, value?: string) => invoke('upload:setPayloadNameOverride', id, value),
      setFolderNameOverride: (value?: string) => invoke('upload:setFolderNameOverride', value),
      setRenameReleaseFolder: (value: boolean) => invoke('upload:setRenameReleaseFolder', value),
      setRenameTrackFiles: (value: boolean) => invoke('upload:setRenameTrackFiles', value),
      setStripEmbeddedCoverArt: (value: boolean) => invoke('upload:setStripEmbeddedCoverArt', value),
      applyTagsAndNames: (confirmed = false) => invoke('upload:applyTagsAndNames', confirmed),
      revertFiles: () => invoke('upload:revertFiles'),
      setTagsCursor: (cursor: number) => invoke('upload:setTagsCursor', cursor),
      setSpectralIds: (ids: number[]) => invoke('upload:setSpectralIds', ids),
      regenerateSpectrals: () => invoke('upload:regenerateSpectrals'),
      refreshFileChecks: () => invoke('upload:refreshFileChecks'),
      resolveStructureItems: (ids: string[], action: 'keep' | 'quarantine' | 'restore') =>
        invoke('upload:resolveStructureItems', ids, action),
      repairFlacIntegrity: () => invoke('upload:repairFlacIntegrity'),
      refreshMetadata: () => invoke('upload:refreshMetadata'),
      refreshTags: () => invoke('upload:refreshTags'),
      setTranscodeSelection: (optionIds: string[]) => invoke('upload:setTranscodeSelection', optionIds),
      setTranscodeEssentialOnly: (essentialOnly: boolean) =>
        invoke('upload:setTranscodeEssentialOnly', essentialOnly),
      refreshTranscode: () => invoke('upload:refreshTranscode'),
      runTranscode: () => invoke('upload:runTranscode'),
      ensureUploadReport: () => invoke('upload:ensureUploadReport'),
      updateUploadReport: (patch: IpcInvokeArgs<'upload:updateUploadReport'>[0]) =>
        invoke('upload:updateUploadReport', patch),
      previewBbcode: (options: IpcInvokeArgs<'upload:previewBbcode'>[0]) => invoke('upload:previewBbcode', options),
      searchTrackerGroups: (options?: IpcInvokeArgs<'upload:searchTrackerGroups'>[0]) =>
        invoke('upload:searchTrackerGroups', options),
      fetchTorrentGroup: (trackerId: IpcInvokeArgs<'upload:fetchTorrentGroup'>[0], groupId: number) =>
        invoke('upload:fetchTorrentGroup', trackerId, groupId),
      resolveTorrentGroupId: (trackerId: IpcInvokeArgs<'upload:resolveTorrentGroupId'>[0], torrentId: number) =>
        invoke('upload:resolveTorrentGroupId', trackerId, torrentId),
      submitUpload: () => invoke('upload:submitUpload'),
      startSeed: () => invoke('upload:startSeed'),
      saveTorrent: (submissionId: string) => invoke('upload:saveTorrent', submissionId),
      saveTorrents: () => invoke('upload:saveTorrents'),
      finish: () => invoke('upload:finish'),
      listSpectrals: () => invoke('upload:listSpectrals'),
      cancel: () => invoke('upload:cancel'),
      onState: (callback: (state: IpcEventMap['upload:state']) => void) => on('upload:state', callback),
      onNotify: (callback: (payload: IpcEventMap['upload:notify']) => void) => on('upload:notify', callback)
    },
    workspace: {
      info: () => invoke('workspace:info'),
      clear: () => invoke('workspace:clear')
    },
    dialog: {
      pickDirectory: () => invoke('dialog:pickDirectory'),
      pickFile: (options?: IpcInvokeArgs<'dialog:pickFile'>[0]) => invoke('dialog:pickFile', options)
    },
    shell: {
      revealPath: (path: string) => invoke('shell:revealPath', path),
      openPath: (path: string) => invoke('shell:openPath', path)
    },
    fs: {
      list: (options: IpcInvokeArgs<'fs:list'>[0]) => invoke('fs:list', options)
    },
    health: {
      refresh: (source?: IpcInvokeArgs<'health:refresh'>[0]) => invoke('health:refresh', source),
      onUpdate: (callback: (result: IpcEventMap['health:updated']) => void) => on('health:updated', callback)
    },
    diagnostics: {
      report: () => invoke('diagnostics:report'),
      logPath: () => invoke('diagnostics:logPath')
    },
    updates: {
      check: () => invoke('updates:check')
    },
    /** Desktop only: the path of a file dropped on the window. */
    files,
    host: transport.host,
    platform: transport.platform
  }
}

export type GravlaxAPI = ReturnType<typeof createApi>
