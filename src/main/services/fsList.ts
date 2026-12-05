import { readdir, stat } from 'node:fs/promises'
import { dirname, extname, join } from 'node:path'
import type { FsListOptions, FsListResult } from '@shared/ipc'
import { compareNatural } from '@shared/naturalSort'
import type { PathPolicy } from './pathPolicy'

/** Lists one folder for the folder browser, or the browse roots when no path is given. */
export async function listFolder(policy: PathPolicy, options: FsListOptions): Promise<FsListResult> {
  if (options.path === undefined) {
    return {
      path: null,
      parent: null,
      entries: policy.roots().map((path) => ({ name: path, path, kind: 'directory' }))
    }
  }

  const path = await policy.check(options.path)
  const extensions = options.extensions?.map((ext) => ext.toLowerCase().replace(/^\./, ''))
  const entries: FsListResult['entries'] = []
  for (const entry of await readdir(path, { withFileTypes: true })) {
    if (!options.showHidden && entry.name.startsWith('.')) continue
    const isDirectory = entry.isDirectory() || (entry.isSymbolicLink() && (await isFolder(join(path, entry.name))))
    if (isDirectory) {
      entries.push({ name: entry.name, path: join(path, entry.name), kind: 'directory' })
    } else if (options.kind === 'file' && matchesExtension(entry.name, extensions)) {
      entries.push({ name: entry.name, path: join(path, entry.name), kind: 'file' })
    }
  }
  entries.sort((a, b) =>
    a.kind === b.kind ? compareNatural(a.name.toLowerCase(), b.name.toLowerCase()) : a.kind === 'directory' ? -1 : 1
  )
  // Up goes back to the list of roots when the parent is off limits.
  const parent = dirname(path)
  const allowed = parent !== path && (await policy.check(parent).then(() => true, () => false))
  return { path, parent: allowed ? parent : null, entries }
}

function matchesExtension(name: string, extensions: string[] | undefined): boolean {
  if (!extensions || extensions.length === 0 || extensions.includes('*')) return true
  return extensions.includes(extname(name).slice(1).toLowerCase())
}

function isFolder(path: string): Promise<boolean> {
  return stat(path).then((info) => info.isDirectory(), () => false)
}
