import { mkdir, mkdtemp, readdir, rm, stat } from 'node:fs/promises'
import * as fs from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { trashInDataDir } from '../trash'

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>()
  return { ...actual, rename: vi.fn(actual.rename) }
})

let root: string
const now = () => new Date('2026-01-02T03:04:05.678Z')
const allow = async () => {}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'gravlax-trash-'))
  await mkdir(join(root, 'music/Album'), { recursive: true })
})

afterEach(async () => {
  vi.mocked(fs.rename).mockClear()
  await rm(root, { recursive: true, force: true })
})

describe('trashInDataDir', () => {
  it('moves the folder into a dated trash folder', async () => {
    await trashInDataDir(join(root, 'data'), allow, now)(join(root, 'music/Album'))
    expect((await stat(join(root, 'data/trash/2026-01-02T03-04-05-678Z/Album'))).isDirectory()).toBe(true)
    await expect(stat(join(root, 'music/Album'))).rejects.toThrow()
  })

  it('keeps the folder when it is on another drive', async () => {
    vi.mocked(fs.rename).mockRejectedValueOnce(Object.assign(new Error('cross-device'), { code: 'EXDEV' }))
    await expect(trashInDataDir(join(root, 'data'), allow, now)(join(root, 'music/Album'))).rejects.toThrow(
      'different drive'
    )
    expect((await stat(join(root, 'music/Album'))).isDirectory()).toBe(true)
    expect(await readdir(join(root, 'data/trash'))).toEqual([])
  })

  it('keeps a folder the path check refuses', async () => {
    const refuse = async () => {
      throw new Error('outside the folders you allowed')
    }
    await expect(trashInDataDir(join(root, 'data'), refuse, now)(join(root, 'music/Album'))).rejects.toThrow('outside')
    expect((await stat(join(root, 'music/Album'))).isDirectory()).toBe(true)
  })
})
