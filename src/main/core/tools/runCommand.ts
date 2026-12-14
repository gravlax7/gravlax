import { spawn } from 'node:child_process'
import { open } from 'node:fs/promises'
import { automaticToolResolver, type ToolId, type ToolResolver } from './binaries'

export interface RunCommandOptions {
  cwd?: string
  inputFile?: string
}

// stdout and stderr are kept apart: callers parse stdout (sox --i -D prints a
// bare duration there), and folding in a warning would break that parse.
export async function runCommand(
  name: ToolId,
  args: string[],
  signal?: AbortSignal,
  input?: string | Uint8Array,
  tools: ToolResolver = automaticToolResolver,
  options: RunCommandOptions = {}
): Promise<Buffer> {
  const executable = await tools.require(name)
  const inputHandle = options.inputFile !== undefined ? await open(options.inputFile, 'r') : null
  try {
    return await new Promise((resolve, reject) => {
      const child = spawn(executable, args, {
        signal,
        cwd: options.cwd,
        stdio: [inputHandle ? inputHandle.fd : 'pipe', 'pipe', 'pipe'],
        windowsHide: true
      })
      const out: Buffer[] = []
      const err: Buffer[] = []
      child.stdout!.on('data', (c: Buffer) => out.push(c))
      child.stderr!.on('data', (c: Buffer) => err.push(c))
      if (!inputHandle) {
        if (input !== undefined) child.stdin!.end(input)
        else child.stdin!.end()
      }
      child.on('error', reject)
      child.on('close', (code) => {
        if (code === 0) {
          resolve(Buffer.concat(out))
          return
        }
        const trimmed = Buffer.concat(err).toString('utf8').trim()
        reject(new Error(trimmed || `command failed: ${name}`))
      })
    })
  } finally {
    await inputHandle?.close()
  }
}
