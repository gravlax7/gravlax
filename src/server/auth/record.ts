import { randomBytes } from 'node:crypto'
import { link, readFile, stat, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { writeFileAtomic } from '@main/core/appdata/writeFileAtomic'
import { CURRENT_PARAMS, deriveKey, hashPassword } from './password'
import { newDataKey, unwrapKey, wrapKey } from './secrets'

const recordSchema = z.object({
  version: z.literal(1),
  username: z.string(),
  passwordHash: z.string(),
  kek: z.object({ salt: z.string(), params: z.string() }),
  wrappedDataKey: z.string(),
  browseRoots: z.array(z.string()),
  unrestricted: z.boolean(),
  passwordChangedAt: z.string()
})

export type AuthRecord = z.infer<typeof recordSchema>

const ALLOWED_MODES = [0o600, 0o640, 0o400, 0o440]

export class RecordExistsError extends Error {
  constructor() {
    super('an account already exists')
  }
}

export function authPath(dataDir: string): string {
  return join(dataDir, 'auth.json')
}

/** The auth record, or null before setup. Refuses a file others can read or write. */
export async function loadRecord(dataDir: string): Promise<AuthRecord | null> {
  const path = authPath(dataDir)
  let mode: number
  try {
    mode = (await stat(path)).mode & 0o777
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw err
  }
  if (process.platform !== 'win32' && !ALLOWED_MODES.includes(mode)) {
    throw new Error(`${path} has mode ${mode.toString(8)}; run: chmod 600 ${path}`)
  }
  return recordSchema.parse(JSON.parse(await readFile(path, 'utf8')))
}

/** A record for a new account, with a new data key wrapped by the password. */
export async function newRecord(username: string, password: string): Promise<{ record: AuthRecord; dataKey: Buffer }> {
  const dataKey = newDataKey()
  const fields = await passwordFields(password, dataKey)
  return {
    record: { version: 1, username: username.trim(), ...fields, browseRoots: [], unrestricted: false },
    dataKey
  }
}

/** The fields that change with the password: the hash and the wrapped data key. */
export async function passwordFields(
  password: string,
  dataKey: Buffer
): Promise<Pick<AuthRecord, 'passwordHash' | 'kek' | 'wrappedDataKey' | 'passwordChangedAt'>> {
  const salt = randomBytes(16)
  const [passwordHash, kek] = await Promise.all([hashPassword(password), deriveKey(password, salt)])
  return {
    passwordHash,
    kek: { salt: salt.toString('base64url'), params: CURRENT_PARAMS },
    wrappedDataKey: wrapKey(dataKey, kek),
    passwordChangedAt: new Date().toISOString()
  }
}

/** Throws when the password does not unwrap the key. */
export async function unlockDataKey(record: AuthRecord, password: string): Promise<Buffer> {
  const kek = await deriveKey(password, Buffer.from(record.kek.salt, 'base64url'), record.kek.params)
  return unwrapKey(record.wrappedDataKey, kek)
}

/** Writes the first record. Throws RecordExistsError if another writer got there first. */
export async function createRecordFile(dataDir: string, record: AuthRecord): Promise<void> {
  const path = authPath(dataDir)
  const temporary = `${path}.${randomBytes(6).toString('hex')}.tmp`
  await writeFile(temporary, json(record), { mode: 0o600 })
  try {
    // link() fails if the target exists, so two writers can't both win.
    await link(temporary, path)
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'EEXIST') throw new RecordExistsError()
    throw err
  } finally {
    await unlink(temporary).catch(() => {})
  }
}

export async function saveRecord(dataDir: string, record: AuthRecord): Promise<void> {
  const path = authPath(dataDir)
  if (process.platform !== 'win32' && ((await stat(path)).mode & 0o200) === 0) {
    throw new Error('auth file is read-only')
  }
  await writeFileAtomic(path, json(record))
}

function json(record: AuthRecord): string {
  return `${JSON.stringify(record, null, 2)}\n`
}
