import { app, BrowserWindow, dialog, ipcMain, protocol, shell } from 'electron'
import { join } from 'node:path'
import type { IpcInvokeChannel } from '@shared/ipc'
import { createBackend, FileAccessError, readServedFile, type Send } from './backend'
import { invokeHandler } from './handlers'
import { checkForUpdate } from './services/updateCheck'
import { openPathInShell } from './services/openPath'
import { unrestrictedPathPolicy } from './services/pathPolicy'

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

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 960,
    minHeight: 640,
    show: false,
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    backgroundColor: '#0d0d0f',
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

async function showOpenDialog(options: Electron.OpenDialogOptions): Promise<string | null> {
  const result = mainWindow
    ? await dialog.showOpenDialog(mainWindow, options)
    : await dialog.showOpenDialog(options)
  return result.canceled ? null : (result.filePaths[0] ?? null)
}

app.whenReady().then(async () => {
  const send: Send = (channel, payload) => {
    if (!mainWindow || mainWindow.isDestroyed()) return
    mainWindow.webContents.send(channel, payload)
  }

  const backend = await createBackend({
    userDataPath: app.getPath('userData'),
    appVersion: app.getVersion(),
    logsPath: app.getPath('logs'),
    send,
    trashItem: (path) => shell.trashItem(path),
    openExternal: async (url) => {
      const parsed = new URL(String(url ?? '').trim())
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        throw new Error('only http(s) URLs can be opened')
      }
      await shell.openExternal(parsed.toString())
    },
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
    pickDirectory: (purpose) =>
      showOpenDialog({
        defaultPath: purpose === 'torrents' ? app.getPath('downloads') : undefined,
        properties: ['openDirectory', 'createDirectory']
      }),
    pickFile: (options) => showOpenDialog({ properties: ['openFile'], filters: options?.filters }),
    revealPath: async (path) => shell.showItemInFolder(path),
    openPath: (path) => openPathInShell(path, shell.openPath),
    checkForUpdates: () => {
      const currentVersion = app.getVersion()
      if (!app.isPackaged) return Promise.resolve({ status: 'disabled', currentVersion })
      return checkForUpdate({ currentVersion })
    },
    pathPolicy: unrestrictedPathPolicy()
  })

  protocol.handle('gravlax-spectral', async (request) => {
    try {
      const path = await backend.resolveWorkspaceFile(new URL(request.url).searchParams.get('path') ?? '')
      const { data, type } = await readServedFile(path)
      return new Response(data, { headers: { 'Content-Type': type, 'Cache-Control': 'no-cache' } })
    } catch (err) {
      const status = err instanceof FileAccessError ? err.status : 404
      return new Response(err instanceof Error ? err.message : String(err), { status })
    }
  })

  for (const channel of Object.keys(backend.handlers) as IpcInvokeChannel[]) {
    ipcMain.handle(channel, (_event, ...args: unknown[]) => invokeHandler(backend.handlers, channel, args))
  }

  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })

  // Persisting is debounced; without this a quit inside the window loses the
  // last edit. `app.quit()` does not reliably restart a quit that this handler
  // cancelled, so end the process directly after the save completes.
  let savingBeforeQuit = false
  app.on('before-quit', (event) => {
    event.preventDefault()
    if (savingBeforeQuit) return
    savingBeforeQuit = true
    void backend.flushPersist().finally(() => {
      app.exit(0)
    })
  })
})

app.on('window-all-closed', () => {
  app.quit()
})
