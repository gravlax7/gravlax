import { homedir } from 'node:os'
import { parse, resolve } from 'node:path'
import { expandPath } from '../core/config/paths'

/** Decides which paths the UI may browse or name. */
export interface PathPolicy {
  /** Where the folder browser starts. */
  roots(): string[]
  /** Returns the resolved path (`~` expanded), or throws when it is not allowed. */
  check(path: string): Promise<string>
}

/** Allows every path. The roots are the home folder and the drive it lives on. */
export function unrestrictedPathPolicy(): PathPolicy {
  const home = homedir()
  const roots = [...new Set([home, parse(home).root])]
  return {
    roots: () => roots,
    check: async (path) => resolve(expandPath(path).path)
  }
}
