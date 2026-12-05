import { mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { dataDirOption } from '../options'
import { passwordProblem, usernameProblem } from './password'
import { authPath, createRecordFile, loadRecord, newRecord, passwordFields, RecordExistsError, saveRecord } from './record'
import { newDataKey } from './secrets'

export const COMMANDS = ['bootstrap-auth', 'reset-password'] as const

/** `bootstrap-auth --username <name>` and `reset-password`. Passwords come from the TTY, or stdin when piped. */
export async function runCommand(command: (typeof COMMANDS)[number], argv: string[], env: NodeJS.ProcessEnv): Promise<void> {
  const { values } = parseArgs({
    args: argv,
    options: { 'data-dir': { type: 'string' }, username: { type: 'string' } },
    strict: true
  })
  const dataDir = dataDirOption(values['data-dir'], env)
  const input = new Prompter()
  try {
    if (command === 'bootstrap-auth') await bootstrap(dataDir, values.username ?? '', input)
    else await resetPassword(dataDir, input)
  } finally {
    input.close()
  }
}

async function bootstrap(dataDir: string, username: string, input: Prompter): Promise<void> {
  const problem = usernameProblem(username)
  if (problem) throw new Error(`${problem} Pass it with --username.`)
  if (await loadRecord(dataDir)) throw new Error(`an account already exists in ${authPath(dataDir)}`)
  const password = await input.newPassword()
  await mkdir(dataDir, { recursive: true, mode: 0o700 })
  try {
    await createRecordFile(dataDir, (await newRecord(username, password)).record)
  } catch (err) {
    if (err instanceof RecordExistsError) throw new Error(`an account already exists in ${authPath(dataDir)}`)
    throw err
  }
  console.log(`Account "${username.trim()}" created. Restart the server if it is running.`)
}

async function resetPassword(dataDir: string, input: Prompter): Promise<void> {
  const record = await loadRecord(dataDir)
  if (!record) throw new Error(`no account in ${dataDir}; start the server or run bootstrap-auth`)
  console.log('Without the old password the saved secrets (API keys, cookies, passwords) are lost.')
  console.log('You will need to enter them again in Settings.')
  if ((await input.line('Type yes to go on: ')).trim().toLowerCase() !== 'yes') throw new Error('stopped; nothing changed')
  const password = await input.newPassword()
  // Saved sessions hold the old data key, so they go too.
  await rm(join(dataDir, 'secrets.json'), { force: true })
  await rm(join(dataDir, 'web-sessions.json'), { force: true })
  await saveRecord(dataDir, { ...record, ...(await passwordFields(password, newDataKey())) })
  console.log('Password changed. Restart the server if it is running.')
}

/** Reads lines from the TTY (hiding passwords) or from piped stdin. */
class Prompter {
  private readonly tty = Boolean(process.stdin.isTTY)
  private piped: Promise<string[]> | null = null

  async newPassword(): Promise<string> {
    const password = await this.line('New password: ', true)
    const problem = passwordProblem(password)
    if (problem) throw new Error(problem)
    if (this.tty && (await this.line('Again: ', true)) !== password) throw new Error('the passwords do not match')
    return password
  }

  async line(prompt: string, hidden = false): Promise<string> {
    if (!this.tty) {
      this.piped ??= readAll().then((text) => text.split(/\r?\n/))
      return (await this.piped).shift() ?? ''
    }
    process.stdout.write(prompt)
    return hidden ? readHidden() : readVisible()
  }

  close(): void {
    if (this.tty) process.stdin.pause()
  }
}

async function readAll(): Promise<string> {
  const chunks: Buffer[] = []
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer)
  return Buffer.concat(chunks).toString('utf8')
}

function readVisible(): Promise<string> {
  return new Promise((resolve) => {
    process.stdin.resume()
    process.stdin.once('data', (data) => resolve(data.toString('utf8').replace(/\r?\n$/, '')))
  })
}

/** Raw mode, so the typed characters are not echoed. */
function readHidden(): Promise<string> {
  return new Promise((resolve, reject) => {
    let value = ''
    const done = (result: Error | string): void => {
      process.stdin.off('data', onData)
      process.stdin.setRawMode(false)
      process.stdout.write('\n')
      if (typeof result === 'string') resolve(result)
      else reject(result)
    }
    const onData = (data: Buffer): void => {
      for (const char of data.toString('utf8')) {
        if (char === '\r' || char === '\n') return done(value)
        if (char === '\u0003') return done(new Error('stopped; nothing changed'))
        if (char === '\u007f' || char === '\b') value = [...value].slice(0, -1).join('')
        else value += char
      }
    }
    process.stdin.setRawMode(true)
    process.stdin.resume()
    process.stdin.on('data', onData)
  })
}
