import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { listFolder } from '../fsList'
import { unrestrictedPathPolicy } from '../pathPolicy'

const policy = unrestrictedPathPolicy()
let root: string

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'gravlax-fslist-'))
  for (const name of ['CD10', 'CD2', '.hidden']) await mkdir(join(root, name))
  for (const name of ['b.toml', 'a.conf', '.secret.toml']) await writeFile(join(root, name), '')
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

const names = (result: Awaited<ReturnType<typeof listFolder>>) => result.entries.map((entry) => entry.name)

describe('listFolder', () => {
  it('lists the roots when no path is given', async () => {
    const result = await listFolder(policy, { kind: 'directory' })
    expect(result.path).toBeNull()
    expect(result.entries.map((entry) => entry.path)).toEqual(policy.roots())
  })

  it('sorts folders naturally and hides dot files', async () => {
    const result = await listFolder(policy, { path: root, kind: 'directory' })
    expect(names(result)).toEqual(['CD2', 'CD10'])
    expect(result.parent).not.toBeNull()
  })

  it('goes up to the list of roots when the parent is off limits', async () => {
    const check = async (path: string) => (path.startsWith(root) ? path : Promise.reject(new Error('outside')))
    const result = await listFolder({ roots: () => [root], check }, { path: root, kind: 'directory' })
    expect(result.parent).toBeNull()
  })

  it('goes up past a root when the parent is allowed, as from home on desktop', async () => {
    const result = await listFolder({ roots: () => [root], check: async (path) => path }, { path: root, kind: 'directory' })
    expect(result.parent).not.toBeNull()
  })

  it('shows hidden entries when asked', async () => {
    const result = await listFolder(policy, { path: root, kind: 'directory', showHidden: true })
    expect(names(result)).toEqual(['.hidden', 'CD2', 'CD10'])
  })

  it('lists files after folders and filters them by extension', async () => {
    expect(names(await listFolder(policy, { path: root, kind: 'file' }))).toEqual(['CD2', 'CD10', 'a.conf', 'b.toml'])
    expect(names(await listFolder(policy, { path: root, kind: 'file', extensions: ['.TOML'] }))).toEqual([
      'CD2',
      'CD10',
      'b.toml'
    ])
  })

  it('runs every path through the policy', async () => {
    const refusing = { roots: () => [], check: async () => Promise.reject(new Error('outside the roots')) }
    await expect(listFolder(refusing, { path: root, kind: 'directory' })).rejects.toThrow('outside the roots')
  })
})
