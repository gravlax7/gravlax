import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { ToolResolver } from '../binaries'
import { runCommand } from '../runCommand'

describe('runCommand', () => {
  it('spawns the absolute path returned by the resolver', async () => {
    const tools: ToolResolver = {
      resolve: vi.fn(),
      require: vi.fn(async () => process.execPath)
    }

    const output = await runCommand(
      'sox',
      ['-e', 'process.stdout.write("resolved")'],
      undefined,
      undefined,
      tools
    )

    expect(output.toString()).toBe('resolved')
    expect(tools.require).toHaveBeenCalledWith('sox')
  })

  it('streams inputFile to stdin and respects cwd', async () => {
    const root = await mkdtemp(join(tmpdir(), 'gravlax-run-cmd-'))
    try {
      const inputPath = join(root, '01 曲名.txt')
      await writeFile(inputPath, 'hello-stream', 'utf8')
      const tools: ToolResolver = {
        resolve: vi.fn(),
        require: vi.fn(async () => process.execPath)
      }

      const output = await runCommand(
        'sox',
        [
          '-e',
          'const chunks = []; process.stdin.on("data", (c) => chunks.push(c)); process.stdin.on("end", () => process.stdout.write(process.cwd() + "|" + Buffer.concat(chunks).toString("utf8")));'
        ],
        undefined,
        undefined,
        tools,
        { cwd: root, inputFile: inputPath }
      )

      const [cwd, body] = output.toString('utf8').split('|')
      expect(await realpath(cwd!)).toBe(await realpath(root))
      expect(body).toBe('hello-stream')
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})
