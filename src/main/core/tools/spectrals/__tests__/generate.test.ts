import { access, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { binaryAvailable, writeSyntheticFlac } from '../../__tests__/helpers/audioFixture'
import { generateSpectrals, listSpectralPairs } from '../generate'

const roots: string[] = []

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

describe('generateSpectrals', () => {
  it('runs no more than three track generations at once', async () => {
    const workspacePath = await workspace(5)
    let active = 0
    let maxActive = 0

    await generateSpectrals(workspacePath, {
      readDuration: async () => 10,
      run: async (_name, args) => {
        if (args[0] === '--i') return Buffer.from('10')
        active++
        maxActive = Math.max(maxActive, active)
        await new Promise((resolve) => setTimeout(resolve, 20))
        active--
        return Buffer.alloc(0)
      }
    })

    expect(maxActive).toBe(3)
  })

  it('keeps output numbers tied to source order when tracks finish out of order', async () => {
    const workspacePath = await workspace(3)
    const completed: string[] = []
    const outputs = new Map<string, string[]>()

    await generateSpectrals(workspacePath, {
      readDuration: async () => 10,
      run: async (_name, args, _signal, options) => {
        const input = basename(options?.inputFile ?? '')
        const delay = input === '01.flac' ? 30 : input === '02.flac' ? 20 : 10
        outputs.set(
          input,
          args.flatMap((arg, index) => (arg === '-o' ? [args[index + 1]!] : []))
        )
        await new Promise((resolve) => setTimeout(resolve, delay))
        completed.push(input)
        return Buffer.alloc(0)
      }
    })

    expect(completed).toEqual(['03.flac', '02.flac', '01.flac'])
    expect(outputs.get('01.flac')).toEqual(['01 Full.png', '01 Zoom.png'])
    expect(outputs.get('02.flac')).toEqual(['02 Full.png', '02 Zoom.png'])
    expect(outputs.get('03.flac')).toEqual(['03 Full.png', '03 Zoom.png'])
  })

  it('passes only ASCII arguments to sox and streams non-ASCII input paths via stdin', async () => {
    const root = await mkdtemp(join(tmpdir(), 'gravlax-spectral-unicode-'))
    roots.push(root)
    const workspacePath = join(root, 'アーティスト - アルバム')
    await mkdir(workspacePath)
    const trackPath = join(workspacePath, '01 曲名.flac')
    await writeFile(trackPath, '')

    let seenArgs: string[] = []
    let seenCwd: string | undefined
    let seenInputFile: string | undefined

    await generateSpectrals(workspacePath, {
      readDuration: async () => 12,
      run: async (_name, args, _signal, options) => {
        seenArgs = args
        seenCwd = options?.cwd
        seenInputFile = options?.inputFile
        return Buffer.alloc(0)
      }
    })

    expect(seenArgs.every((arg) => /^[\x20-\x7e]+$/.test(arg))).toBe(true)
    expect(seenArgs).toContain('-t')
    expect(seenArgs).toContain('flac')
    expect(seenArgs).toContain('-')
    expect(seenCwd).toBe(join(root, 'Spectrals'))
    expect(seenInputFile).toBe(trackPath)
  })

  it('generates spectrals for FLAC files with Japanese filenames when sox and flac are available', async () => {
    if (!(await binaryAvailable('sox')) || !(await binaryAvailable('flac'))) return

    const root = await mkdtemp(join(tmpdir(), 'gravlax-spectral-jp-'))
    roots.push(root)
    const workspacePath = join(root, 'アーティスト - アルバム')
    await mkdir(workspacePath)
    await writeSyntheticFlac(join(workspacePath, '01 曲名.flac'))

    const summary = await generateSpectrals(workspacePath, { concurrency: 1 })
    expect(summary.trackCount).toBe(1)

    const pairs = await listSpectralPairs(workspacePath)
    expect(pairs).toHaveLength(1)
    expect(pairs[0]!.filename).toBe('01 曲名.flac')
    await access(pairs[0]!.full)
    await access(pairs[0]!.zoom)
  }, 60_000)
})

async function workspace(trackCount = 1): Promise<string> {
  const root = await testRoot()
  const workspacePath = join(root, 'release')
  await Promise.all(
    Array.from({ length: trackCount }, (_, index) =>
      writeFile(join(root, 'release', `${String(index + 1).padStart(2, '0')}.flac`), '')
    )
  )
  return workspacePath
}

async function testRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'gravlax-spectral-test-'))
  roots.push(root)
  const workspacePath = join(root, 'release')
  await mkdir(workspacePath)
  return root
}
