import type { IpcInvokeArgs } from '@shared/ipc'
import { requestPath } from './components/PathPicker'

/** True when the page was served by the Gravlax server instead of the desktop app. */
export const isWeb = (): boolean => window.gravlax.host === 'web'

/** Opens a web page in a new tab, or in the system browser on the desktop. */
export function openExternal(url: string): void {
  window.open(url, '_blank', 'noopener')
}

/** Copies text, which may still be loading: the clipboard write starts while the click still counts. */
export async function copyText(text: string | Promise<string>): Promise<void> {
  if (!navigator.clipboard) throw new Error('Copy failed: the clipboard needs HTTPS or localhost.')
  try {
    if (typeof text === 'string' || typeof ClipboardItem === 'undefined') {
      await navigator.clipboard.writeText(await text)
    } else {
      const blob = text.then((value) => new Blob([value], { type: 'text/plain' }))
      await navigator.clipboard.write([new ClipboardItem({ 'text/plain': blob })])
    }
  } catch {
    // Report why the text failed to load, if it did.
    throw await Promise.resolve(text).then(() => new Error('Copy failed.'), (err: unknown) => err)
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
