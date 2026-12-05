import { readFile, realpath } from 'node:fs/promises'
import { extname, isAbsolute, relative } from 'node:path'
import type { ToolsConfig } from '@shared/types/config'
import type { UpdateCheckResult } from '@shared/types'
import { createHandlers, type Handlers } from './handlers'
import { UploadSession } from './services/uploadSession'
import { ConfigService, type SecretStore } from './services/configService'
import { UploadStatsService } from './services/uploadStatsService'
import { TorrentExportService } from './services/torrentExportService'
import type { PathPolicy } from './services/pathPolicy'
import { workspaceAvailable, workspaceRoot } from './core/appdata/workspace'
import { SystemToolResolver } from './core/tools/binaries'
import { configureDiagnosticLog } from './core/diagnosticLog'
import { runStartupTasks } from './core/startup/runner'
import { STARTUP_TASKS } from './core/startup/tasks'

/** Sends an `IpcEventMap` event to every open UI. */
export type Send = (channel: string, payload: unknown) => void

/** What only the host around the backend can do: Electron on the desktop, Node on a server. */
export interface HostDeps {
  userDataPath: string
  appVersion: string
  logsPath: string
  send: Send
  trashItem: (path: string) => Promise<void>
  pickSavePath: (filename: string) => Promise<string | null>
  pickDirectory: (purpose: 'any' | 'torrents') => Promise<string | null>
  pickFile: (options?: { filters?: Array<{ name: string; extensions: string[] }> }) => Promise<string | null>
  revealPath: (path: string) => Promise<void>
  openPath: (path: string) => Promise<void>
  openExternal: (url: string) => Promise<void>
  checkForUpdates: () => Promise<UpdateCheckResult>
  pathPolicy: PathPolicy
  /** Set by the server from its flags. The config's tool paths are then ignored and can't be changed. */
  toolPaths?: ToolsConfig
  /** Set by the server, which encrypts the secrets. The desktop keeps them in config.json. */
  secretStore?: SecretStore
}

export interface Backend {
  handlers: Handlers
  flushPersist: () => Promise<void>
  /** Reads the config again, for when the secret store can first decrypt. */
  reloadConfig: () => Promise<void>
  /** Resolves a file the UI may read (spectrals, cover art), or throws a `FileAccessError`. */
  resolveWorkspaceFile: (path: string) => Promise<string>
  /** Finished torrent files by submission ID. */
  torrentPath: (submissionId: string) => string | null
}

export class FileAccessError extends Error {
  constructor(
    readonly status: 400 | 403 | 404,
    message: string
  ) {
    super(message)
  }
}

export async function createBackend(host: HostDeps): Promise<Backend> {
  const { userDataPath, appVersion } = host
  configureDiagnosticLog({
    directory: host.logsPath,
    appVersion,
    platform: process.platform,
    arch: process.arch
  })

  const configService = new ConfigService(userDataPath, host.secretStore)
  await configService.ensureLoaded()
  await runStartupTasks(STARTUP_TASKS, { appVersion, userDataPath, configService })

  const toolResolver = new SystemToolResolver(() => host.toolPaths ?? configService.get().tools)
  const uploadStatsService = new UploadStatsService(userDataPath, (stats) => {
    host.send('stats:changed', stats)
  })
  const uploadSession = new UploadSession({
    appVersion,
    userDataPath,
    getConfig: () => configService.get(),
    trashItem: host.trashItem,
    openExternal: host.openExternal,
    tools: toolResolver,
    send: host.send,
    recordUploadStatistic: async (record) => {
      await uploadStatsService.record(record)
    }
  })
  const torrentExport = new TorrentExportService({
    getUpload: () => uploadSession.getState().upload,
    pickSavePath: host.pickSavePath,
    pickDirectory: () => host.pickDirectory('torrents')
  })

  const resolveWorkspaceFile = async (path: string): Promise<string> => {
    if (!path) throw new FileAccessError(400, 'missing path')
    // Spectrals and cover art both live inside the workspace. Without this the
    // file route is a general-purpose file reader for anything the UI asks.
    const workspaceDirectory = configService.get().directories.workspace
    const status = await workspaceAvailable(userDataPath, workspaceDirectory)
    if (!status.available) throw new FileAccessError(403, 'workspace unavailable')
    let resolved: string
    let resolvedRoot: string
    try {
      ;[resolved, resolvedRoot] = await Promise.all([
        realpath(path),
        realpath(workspaceRoot(userDataPath, workspaceDirectory))
      ])
    } catch (err) {
      throw new FileAccessError(404, String(err))
    }
    const rel = relative(resolvedRoot, resolved)
    if (rel.startsWith('..') || isAbsolute(rel)) throw new FileAccessError(403, 'path outside workspace')
    return resolved
  }

  return {
    handlers: createHandlers({
      userDataPath,
      configService,
      uploadStatsService,
      uploadSession,
      toolResolver,
      torrentExport,
      host
    }),
    flushPersist: () => uploadSession.flushPersist(),
    reloadConfig: () => configService.reload(),
    resolveWorkspaceFile,
    torrentPath: (submissionId) => {
      const submission = (uploadSession.getState().upload.submissions ?? []).find(
        (item) => item.id === submissionId && item.status === 'done'
      )
      return submission?.torrentPath ?? null
    }
  }
}

export async function readServedFile(path: string): Promise<{ data: Buffer; type: string }> {
  const data = await readFile(path)
  return { data, type: contentType(path) }
}

function contentType(path: string): string {
  switch (extname(path).toLowerCase()) {
    case '.png':
      return 'image/png'
    case '.jpg':
    case '.jpeg':
      return 'image/jpeg'
    case '.log':
    case '.txt':
      return 'text/plain; charset=utf-8'
    case '.torrent':
      return 'application/x-bittorrent'
    default:
      return 'application/octet-stream'
  }
}
