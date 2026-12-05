import { argon2, randomBytes, timingSafeEqual } from 'node:crypto'

/** RFC 9106's second choice: 64 MiB, 3 passes, 1 lane. */
export const CURRENT_PARAMS = 'm=65536,t=3,p=1'

const MIN_PASSWORD_CHARS = 12
const MAX_PASSWORD_BYTES = 1024
const MAX_USERNAME_CHARS = 64

/** argon2id of the password (NFC) under `params`, such as `m=65536,t=3,p=1`. */
export function deriveKey(password: string, salt: Buffer, params = CURRENT_PARAMS): Promise<Buffer> {
  const { m, t, p } = parseParams(params)
  return new Promise((resolve, reject) => {
    argon2(
      'argon2id',
      { message: password.normalize('NFC'), nonce: salt, memory: m, passes: t, parallelism: p, tagLength: 32 },
      (err, key) => (err ? reject(err) : resolve(key))
    )
  })
}

/** A PHC string: `$argon2id$v=19$m=65536,t=3,p=1$<salt>$<hash>`. */
export async function hashPassword(password: string, params = CURRENT_PARAMS): Promise<string> {
  const salt = randomBytes(16)
  const hash = await deriveKey(password, salt, params)
  return `$argon2id$v=19$${params}$${b64(salt)}$${b64(hash)}`
}

export async function verifyPassword(password: string, phc: string): Promise<boolean> {
  const parts = phc.split('$')
  if (parts.length !== 6 || parts[1] !== 'argon2id') return false
  const expected = Buffer.from(parts[5]!, 'base64')
  const actual = await deriveKey(password, Buffer.from(parts[4]!, 'base64'), parts[3]!)
  return actual.length === expected.length && timingSafeEqual(actual, expected)
}

export function needsRehash(phc: string): boolean {
  return phc.split('$')[3] !== CURRENT_PARAMS
}

/** Why the password is refused, or null when it is fine. */
export function passwordProblem(password: string): string | null {
  if ([...password.normalize('NFC')].length < MIN_PASSWORD_CHARS) {
    return `The password needs at least ${MIN_PASSWORD_CHARS} characters.`
  }
  if (Buffer.byteLength(password.normalize('NFC')) > MAX_PASSWORD_BYTES) {
    return `The password can be at most ${MAX_PASSWORD_BYTES} bytes.`
  }
  return null
}

export function usernameProblem(username: string): string | null {
  const length = [...username.trim()].length
  if (length < 1 || length > MAX_USERNAME_CHARS) return `The username needs 1 to ${MAX_USERNAME_CHARS} characters.`
  return null
}

export function sameUsername(a: string, b: string): boolean {
  return a.trim().normalize('NFC').toLowerCase() === b.trim().normalize('NFC').toLowerCase()
}

function parseParams(params: string): { m: number; t: number; p: number } {
  const values = Object.fromEntries(params.split(',').map((pair) => pair.split('=') as [string, string]))
  const [m, t, p] = [values.m, values.t, values.p].map(Number)
  if (!m || !t || !p) throw new Error(`bad argon2 params: ${params}`)
  return { m, t, p }
}

function b64(data: Buffer): string {
  return data.toString('base64').replace(/=+$/, '')
}
