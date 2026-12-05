import { realpath, stat } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, parse, relative, resolve, sep } from 'node:path'
import { FileAccessError } from '@main/backend'
import { expandPath } from '@main/core/config/paths'
import { workspaceRoot } from '@main/core/appdata/workspace'
import type { PathPolicy } from '@main/services/pathPolicy'
import type { Roots } from '@shared/auth'

/**
 * Allows paths inside a browse root or the default workspace, after following symlinks.
 * Not the rest of the data folder: it holds auth.json, secrets.json and the sessions.
 * `roots` is read on every call, so a change to the roots applies at once.
 */
export function serverPathPolicy(dataDir: string, roots: () => Roots): PathPolicy {
  const dataRoot = realpath(dataDir).then((real) => workspaceRoot(real))
  return {
    roots: () => (roots().unrestricted ? [parse(resolve(dataDir)).root] : roots().browseRoots),
    check: async (path) => {
      const resolved = await realpathOrParent(resolve(expandPath(path).path))
      const { browseRoots, unrestricted } = roots()
      if (unrestricted || [await dataRoot, ...browseRoots].some((root) => inside(root, resolved))) return resolved
      throw new FileAccessError(403, `${path} is outside the folders you allowed in Settings → Account`)
    }
  }
}

/** Checks and `realpath`s new roots. Each must be an existing folder. */
export async function cleanRoots(paths: string[]): Promise<string[]> {
  const result: string[] = []
  for (const path of paths) {
    const expanded = expandPath(path.trim()).path
    if (!isAbsolute(expanded)) throw new FileAccessError(400, `${path} is not an absolute path`)
    const real = await realpath(expanded).catch(() => null)
    if (!real || !(await stat(real)).isDirectory()) throw new FileAccessError(400, `${path} is not a folder`)
    if (!result.includes(real)) result.push(real)
  }
  return result
}

/** `realpath` of the nearest part of the path that exists, plus the rest. */
async function realpathOrParent(path: string): Promise<string> {
  try {
    return await realpath(path)
  } catch (err) {
    const parent = dirname(path)
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT' || parent === path) throw err
    return join(await realpathOrParent(parent), basename(path))
  }
}

function inside(root: string, path: string): boolean {
  const rel = relative(root, path)
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel))
}
