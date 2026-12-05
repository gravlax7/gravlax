import { contextBridge, ipcRenderer, webUtils } from 'electron'
import { createApi } from '../shared/api'

const api = createApi(
  {
    invoke: (channel, args) => ipcRenderer.invoke(channel, ...args),
    on: (channel, callback) => {
      const listener = (_event: unknown, payload: Parameters<typeof callback>[0]): void => callback(payload)
      ipcRenderer.on(channel, listener)
      return () => ipcRenderer.removeListener(channel, listener)
    },
    host: 'desktop',
    platform: process.platform
  },
  { getPathForFile: (file) => webUtils.getPathForFile(file) }
)

contextBridge.exposeInMainWorld('gravlax', api)
