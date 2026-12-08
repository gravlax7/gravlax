import { app, BrowserWindow, clipboard, dialog, nativeTheme, protocol, shell } from 'electron'
import { readFile, realpath } from 'node:fs/promises'
import { extname, join, relative, isAbsolute } from 'node:path'
import { themeBackground } from '@shared/theme'
import { registerIpc } from './ipc'
import { UploadSession } from './services/uploadSession'
import { ConfigService } from './services/configService'
import { UploadStatsService } from './services/uploadStatsService'
import { workspaceAvailable, workspaceRoot } from './core/appdata/workspace'
import { SystemToolResolver } from './core/tools/binaries'
import { checkForUpdate } from './services/updateCheck'
import { openPathInShell } from './services/openPath'
import { TorrentExportService } from './services/torrentExportService'
import {
  configureDiagnosticLog,
  diagnosticLogPath,
  trackerDiagnosticReport
} from './core/diagnosticLog'
import { runStartupTasks } from './core/startup/runner'
import { STARTUP_TASKS } from './core/startup/tasks'

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'gravlax-spectral',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      bypassCSP: true,
      stream: true,
      corsEnabled: true
    }
  }
])

let mainWindow: BrowserWindow | null = null

function createWindow(backgroundColor: string): void {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 960,
    minHeight: 640,
    show: false,
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    backgroundColor,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })

  mainWindow.on('ready-to-show', () => mainWindow?.show())
  mainWindow.on('closed', () => {
    mainWindow = null
  })

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const parsed = new URL(url)
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        void shell.openExternal(parsed.toString())
      }
    } catch {
      /* ignore invalid urls */
    }
    return { action: 'deny' }
  })

  if (process.env.ELECTRON_RENDERER_URL) {
    mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

app.whenReady().then(async () => {
  configureDiagnosticLog({
    directory: app.getPath('logs'),
    appVersion: app.getVersion(),
    platform: process.platform,
    arch: process.arch
  })

  const userDataPath = app.getPath('userData')
  const appVersion = app.getVersion()
  const configService = new ConfigService(userDataPath)
  await configService.ensureLoaded()
  await runStartupTasks(STARTUP_TASKS, { appVersion, userDataPath, configService })

  protocol.handle('gravlax-spectral', async (request) => {
    try {
      const url = new URL(request.url)
      const filePath = url.searchParams.get('path')
      if (!filePath) {
        return new Response('missing path', { status: 400 })
      }
      // Spectrals and cover art both live inside the workspace. Without this the
      // scheme is a general-purpose file reader for anything the renderer asks.
      const workspaceDirectory = configService.get().directories.workspace
      const status = await workspaceAvailable(userDataPath, workspaceDirectory)
      if (!status.available) return new Response('workspace unavailable', { status: 403 })
      const root = workspaceRoot(userDataPath, workspaceDirectory)
      if (!root) return new Response('workspace unavailable', { status: 403 })
      const [resolved, resolvedRoot] = await Promise.all([realpath(filePath), realpath(root)])
      const rel = relative(resolvedRoot, resolved)
      if (rel.startsWith('..') || isAbsolute(rel)) {
        return new Response('path outside workspace', { status: 403 })
      }
      const data = await readFile(resolved)
      const ext = extname(resolved).toLowerCase()
      const type =
        ext === '.png' ? 'image/png' : ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : 'application/octet-stream'
      return new Response(data, {
        headers: {
          'Content-Type': type,
          'Cache-Control': 'no-cache'
        }
      })
    } catch (err) {
      return new Response(String(err), { status: 404 })
    }
  })

  const toolResolver = new SystemToolResolver(() => configService.get().tools)
  const send = (channel: string, payload: unknown): void => {
    if (!mainWindow || mainWindow.isDestroyed()) return
    mainWindow.webContents.send(channel, payload)
  }
  const uploadStatsService = new UploadStatsService(userDataPath, (stats) => {
    send('stats:changed', stats)
  })

  const openExternalUrl = async (url: string): Promise<void> => {
    const parsed = new URL(String(url ?? '').trim())
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error('only http(s) URLs can be opened')
    }
    await shell.openExternal(parsed.toString())
  }

  const uploadSession = new UploadSession({
    appVersion,
    userDataPath,
    getConfig: () => configService.get(),
    trashItem: (path) => shell.trashItem(path),
    openExternal: openExternalUrl,
    tools: toolResolver,
    send,
    recordUploadStatistic: async (record) => {
      await uploadStatsService.record(record)
    }
  })
  const torrentExportService = new TorrentExportService({
    getUpload: () => uploadSession.getState().upload,
    pickSavePath: async (filename) => {
      const options: Electron.SaveDialogOptions = {
        defaultPath: join(app.getPath('downloads'), filename),
        filters: [{ name: 'Torrent files', extensions: ['torrent'] }]
      }
      const result = mainWindow
        ? await dialog.showSaveDialog(mainWindow, options)
        : await dialog.showSaveDialog(options)
      return result.canceled ? null : (result.filePath ?? null)
    },
    pickDirectory: async () => {
      const options: Electron.OpenDialogOptions = {
        defaultPath: app.getPath('downloads'),
        properties: ['openDirectory', 'createDirectory']
      }
      const result = mainWindow
        ? await dialog.showOpenDialog(mainWindow, options)
        : await dialog.showOpenDialog(options)
      return result.canceled ? null : (result.filePaths[0] ?? null)
    }
  })

  registerIpc({
    userDataPath,
    configService,
    uploadStatsService,
    uploadSession,
    toolResolver,
    send,
    saveTorrent: (submissionId) => torrentExportService.saveOne(submissionId),
    saveTorrents: () => torrentExportService.saveAll(),
    pickDirectory: async () => {
      const result = mainWindow
        ? await dialog.showOpenDialog(mainWindow, { properties: ['openDirectory', 'createDirectory'] })
        : await dialog.showOpenDialog({ properties: ['openDirectory', 'createDirectory'] })
      return result.canceled ? null : (result.filePaths[0] ?? null)
    },
    pickFile: async (options) => {
      const dialogOptions: Electron.OpenDialogOptions = {
        properties: ['openFile'],
        filters: options?.filters
      }
      const result = mainWindow
        ? await dialog.showOpenDialog(mainWindow, dialogOptions)
        : await dialog.showOpenDialog(dialogOptions)
      return result.canceled ? null : (result.filePaths[0] ?? null)
    },
    revealPath: async (path) => {
      shell.showItemInFolder(path)
    },
    openPath: (path) => openPathInShell(path, shell.openPath),
    openExternal: openExternalUrl,
    writeClipboardText: (text) => clipboard.writeText(text),
    diagnosticReport: () => trackerDiagnosticReport(),
    revealDiagnosticLog: async () => shell.showItemInFolder(await diagnosticLogPath()),
    checkForUpdates: () => {
      const currentVersion = app.getVersion()
      if (!app.isPackaged) return Promise.resolve({ status: 'disabled', currentVersion })
      return checkForUpdate({ currentVersion })
    }
  })

  createWindow(themeBackground(configService.get().appearance.theme, nativeTheme.shouldUseDarkColors))

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow(themeBackground(configService.get().appearance.theme, nativeTheme.shouldUseDarkColors))
    }
  })

  // Persisting is debounced; without this a quit inside the window loses the
  // last edit. `app.quit()` does not reliably restart a quit that this handler
  // cancelled, so end the process directly after the save completes.
  let savingBeforeQuit = false
  app.on('before-quit', (event) => {
    event.preventDefault()
    if (savingBeforeQuit) return
    savingBeforeQuit = true
    void uploadSession.flushPersist().finally(() => {
      app.exit(0)
    })
  })
})

app.on('window-all-closed', () => {
  app.quit()
})
