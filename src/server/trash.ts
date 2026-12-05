import { mkdir, rename, rmdir } from 'node:fs/promises'
import { basename, join } from 'node:path'

/** A server has no system Trash, so deleted folders go to `<dataDir>/trash/<timestamp>/`. */
export function trashInDataDir(dataDir: string, now: () => Date = () => new Date()) {
  return async (path: string): Promise<void> => {
    const folder = join(dataDir, 'trash', now().toISOString().replace(/[:.]/g, '-'))
    await mkdir(folder, { recursive: true })
    try {
      await rename(path, join(folder, basename(path)))
    } catch (err) {
      await rmdir(folder).catch(() => {})
      if ((err as NodeJS.ErrnoException).code === 'EXDEV') {
        throw new Error('it is on a different drive from the data folder')
      }
      throw err
    }
  }
}
