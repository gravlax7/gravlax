import type { IpcInvokeArgs } from '@shared/ipc'
import { requestPath } from './components/PathPicker'

/** True when the page was served by the Gravlax server instead of the desktop app. */
export const isWeb = (): boolean => window.gravlax.host === 'web'

/** Opens a web page in a new tab, or in the system browser on the desktop. */
export function openExternal(url: string): void {
  window.open(url, '_blank', 'noopener')
}

export async function copyText(text: string): Promise<void> {
  if (!navigator.clipboard) throw new Error('Copy failed: the clipboard needs HTTPS or localhost.')
  try {
    await navigator.clipboard.writeText(text)
  } catch {
    throw new Error('Copy failed.')
  }
}

/** A URL the UI can load a workspace file from (spectrals, cover art). */
export function fileUrl(path: string): string {
  const query = `path=${encodeURIComponent(path)}`
  return isWeb() ? `/api/file?${query}` : `gravlax-spectral://local/?${query}`
}

export function pickDirectory(): Promise<string | null> {
  return isWeb() ? requestPath({ kind: 'directory' }) : window.gravlax.dialog.pickDirectory()
}

export function pickFile(options?: IpcInvokeArgs<'dialog:pickFile'>[0]): Promise<string | null> {
  if (!isWeb()) return window.gravlax.dialog.pickFile(options)
  return requestPath({ kind: 'file', extensions: options?.filters?.[0]?.extensions })
}

/** Starts a browser download of a URL the server serves. */
export function download(url: string): void {
  const link = document.createElement('a')
  link.href = url
  link.download = ''
  document.body.append(link)
  link.click()
  link.remove()
}
