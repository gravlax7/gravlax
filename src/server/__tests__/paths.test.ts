import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Roots } from '@shared/auth'
import { defaultConfig } from '@main/core/config/defaults'
import { createHandlers, type HandlerDeps } from '@main/handlers'
import { cleanRoots, serverPathPolicy } from '../auth/paths'

let base: string
let roots: Roots

beforeEach(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), 'gravlax-paths-')))
  for (const dir of ['data', 'music/Album', 'outside']) await mkdir(join(base, dir), { recursive: true })
  await writeFile(join(base, 'outside/config.toml'), '')
  await symlink(join(base, 'outside'), join(base, 'music/escape'))
  roots = { browseRoots: [join(base, 'music')], unrestricted: false }
})

afterEach(async () => {
  await rm(base, { recursive: true, force: true })
})

const policy = () => serverPathPolicy(join(base, 'data'), () => roots)

/** Paths that try to leave the browse root. */
const escapes = () => [join(base, 'music/../outside'), join(base, 'outside'), join(base, 'music/escape'), '/etc']

describe('serverPathPolicy', () => {
  it('allows the roots and the default workspace, including paths that do not exist yet', async () => {
    expect(await policy().check(join(base, 'music/Album'))).toBe(join(base, 'music/Album'))
    expect(await policy().check(join(base, 'music/New/Deep'))).toBe(join(base, 'music/New/Deep'))
    expect(await policy().check(join(base, 'data/workspace'))).toBe(join(base, 'data/workspace'))
    expect(await policy().check(join(base, 'data/workspace/Album'))).toBe(join(base, 'data/workspace/Album'))
  })

  it('refuses the rest of the data folder, where the account and secrets live', async () => {
    for (const path of ['data', 'data/auth.json', 'data/secrets.json', 'data/web-sessions.json']) {
      await expect(policy().check(join(base, path)), path).rejects.toThrow(/outside the folders/)
    }
  })

  it('refuses ../, absolute paths outside the roots and symlinks that leave a root', async () => {
    for (const path of escapes()) await expect(policy().check(path), path).rejects.toThrow(/outside the folders/)
    await expect(policy().check(join(base, 'music/escape/New'))).rejects.toThrow(/outside the folders/)
  })

  it('allows nothing outside the data folder with no roots, and everything when unrestricted', async () => {
    roots = { browseRoots: [], unrestricted: false }
    await expect(policy().check(join(base, 'music/Album'))).rejects.toThrow()
    expect(policy().roots()).toEqual([])
    roots = { browseRoots: [], unrestricted: true }
    expect(await policy().check(join(base, 'outside'))).toBe(join(base, 'outside'))
    expect(policy().roots()).toEqual(['/'])
  })
})

describe('cleanRoots', () => {
  it('resolves symlinks, drops repeats and refuses files, missing and relative paths', async () => {
    expect(await cleanRoots([join(base, 'music/escape'), join(base, 'outside/')])).toEqual([join(base, 'outside')])
    await expect(cleanRoots([join(base, 'outside/config.toml')])).rejects.toThrow('not a folder')
    await expect(cleanRoots([join(base, 'nope')])).rejects.toThrow('not a folder')
    await expect(cleanRoots(['music'])).rejects.toThrow('not an absolute path')
  })
})

describe('call sites', () => {
  function handlers(overrides: Partial<HandlerDeps> = {}) {
    const config = defaultConfig()
    return createHandlers({
      userDataPath: join(base, 'data'),
      configService: { get: () => config },
      uploadSession: { startNew: vi.fn(), resume: vi.fn() },
      host: { pathPolicy: policy() },
      ...overrides
    } as unknown as HandlerDeps)
  }

  it('upload:startNew and upload:resume', async () => {
    const table = handlers()
    for (const path of escapes()) {
      await expect(table['upload:startNew'](path)).rejects.toThrow(/outside the folders/)
      await expect(table['upload:resume'](path)).rejects.toThrow(/outside the folders/)
    }
  })

  it('config:readSalmonImportSources', async () => {
    const result = await handlers()['config:readSalmonImportSources']({ tomlPath: join(base, 'music/escape/config.toml') })
    expect(result).toMatchObject({ ok: false, error: expect.stringMatching(/outside the folders/) })
  })

  it('config:save checks each changed path field', async () => {
    const fields = [
      ['directories', 'source'],
      ['directories', 'torrents'],
      ['directories', 'seeding'],
      ['directories', 'workspace'],
      ['cleanup', 'archiveDirectory'],
      ['transfer', 'privateKeyPath']
    ] as const
    for (const [section, field] of fields) {
      for (const path of escapes()) {
        const next = defaultConfig()
        ;(next[section] as unknown as Record<string, string>)[field] = path
        expect(await handlers()['config:save'](next), `${section}.${field} = ${path}`).toMatchObject({
          ok: false,
          issues: [{ section, field }]
        })
      }
    }
  })

  it('config:save keeps the tool paths the server was started with', async () => {
    const tools = { sox: '/opt/sox', flac: '', metaflac: '', lame: '' }
    const config = defaultConfig()
    const save = vi.fn(async () => ({ ok: true as const }))
    const table = handlers({
      configService: { get: () => config, ensureLoaded: async () => config, prepare: (cfg: unknown) => ({ config: cfg, issues: [] }), save } as never,
      host: { pathPolicy: policy(), toolPaths: tools } as never
    })
    expect((await table['config:load']()).config.tools).toEqual(tools)
    await table['config:save']({ ...config, tools: { ...tools, sox: '/tmp/evil' } })
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ tools: config.tools }))
  })
})
