import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import { z } from 'zod'
import type { LoginRecord, MeReply, Roots } from '@shared/auth'
import { logDiagnostic } from '@main/core/diagnosticLog'
import { cleanRoots } from './paths'
import { createRecordFile, loadRecord, passwordFields, RecordExistsError, saveRecord, unlockDataKey, newRecord, type AuthRecord } from './record'
import { CURRENT_PARAMS, hashPassword, needsRehash, passwordProblem, sameUsername, usernameProblem, verifyPassword } from './password'
import { AuthError } from './errors'
import { RateLimits } from './rateLimit'
import { SessionStore, csrfToken, unwrapSessionKey, type Session } from './sessions'

/** The cookie over plain HTTP. Over HTTPS it is `__Host-gravlax`, which browsers only accept with `Secure`. */
export const COOKIE = 'gravlax_session'
export const SECURE_COOKIE = '__Host-gravlax'

export { AuthError }

export interface Login {
  id: string
  session: Session
}

const bootstrapBody = z.object({ setupToken: z.string(), username: z.string(), password: z.string() })
const loginBody = z.object({ username: z.string(), password: z.string(), remember: z.boolean().optional() })
const rootsBody = z.object({ password: z.string(), browseRoots: z.array(z.string()).max(100), unrestricted: z.boolean() })
const passwordBody = z.object({ current: z.string(), next: z.string() })

/** The one account: setup, login and the live sessions. */
export class Auth {
  /** Printed to stdout at start. Null once an account exists. */
  setupToken: string | null
  readonly limits: RateLimits
  /** Gets the data key after the first setup or login, so the secrets can be read. */
  onUnlock: ((dataKey: Buffer) => Promise<void>) | null = null
  /** Kept in memory once a login or a kept session unwraps it. */
  private dataKey: Buffer | null = null
  /** The last 5 logins since the server started, newest first. */
  private logins: LoginRecord[] = []
  private bootstrapping = false
  private dummyHash: Promise<string> | null = null

  private constructor(
    private readonly dataDir: string,
    private record: AuthRecord | null,
    readonly sessions: SessionStore,
    now: () => number
  ) {
    this.setupToken = record ? null : randomBytes(32).toString('base64url')
    this.limits = new RateLimits(now)
  }

  static async open(dataDir: string, sessionTtlMs: number, now: () => number = Date.now): Promise<Auth> {
    const [record, sessions] = await Promise.all([loadRecord(dataDir), SessionStore.open(dataDir, sessionTtlMs, now)])
    return new Auth(dataDir, record, sessions, now)
  }

  /**
   * The live session the request's cookie names, if any. After a restart, the
   * first kept session to come back hands over the data key.
   */
  async current(req: IncomingMessage, https: boolean): Promise<Login | null> {
    const id = readCookie(req.headers.cookie, https ? SECURE_COOKIE : COOKIE)
    const session = id ? this.sessions.get(id) : null
    if (!id || !session) return null
    if (!this.dataKey && session.wrappedDataKey) {
      let dataKey: Buffer
      try {
        dataKey = unwrapSessionKey(session, id)
      } catch {
        return null
      }
      await this.unlock(dataKey)
    }
    return { id, session }
  }

  me(login: Login | null): MeReply {
    if (!this.record) return { state: 'setup', devNoAuth: false }
    if (!login) return { state: 'login', devNoAuth: false }
    return {
      state: 'ok',
      username: this.record.username,
      csrfToken: csrfToken(login.id),
      roots: this.roots,
      logins: this.logins,
      devNoAuth: false
    }
  }

  get roots(): Roots {
    return { browseRoots: this.record?.browseRoots ?? [], unrestricted: this.record?.unrestricted ?? false }
  }

  /** Needs the password again, so a stolen session can't widen what the server may touch. */
  async setRoots(body: unknown, ip: string): Promise<void> {
    const record = this.requireRecord()
    const { password, browseRoots, unrestricted } = parse(rootsBody, body)
    await this.checkPassword(password, record)
    const next = { ...record, browseRoots: await cleanRoots(browseRoots), unrestricted }
    await saveRecord(this.dataDir, next)
    this.record = next
    logDiagnostic('auth_roots_changed', { ip, rootCount: next.browseRoots.length, unrestricted })
  }

  async bootstrap(body: unknown, ip: string): Promise<Login> {
    if (this.record || !this.setupToken) throw new AuthError(404, 'not found')
    const { setupToken, username, password } = parse(bootstrapBody, body)
    if (!sameSecret(setupToken, this.setupToken)) throw new AuthError(403, 'wrong setup token')
    const problem = usernameProblem(username) ?? passwordProblem(password)
    if (problem) throw new AuthError(400, problem)
    if (this.bootstrapping) throw new AuthError(409, 'setup is already running')
    this.bootstrapping = true
    try {
      const { record, dataKey } = await newRecord(username, password)
      await createRecordFile(this.dataDir, record)
      this.record = record
      this.setupToken = null
      await this.unlock(dataKey)
    } catch (err) {
      if (err instanceof RecordExistsError) throw new AuthError(409, 'an account already exists; restart the server')
      throw err
    } finally {
      this.bootstrapping = false
    }
    logDiagnostic('auth_bootstrap', { ip })
    return this.startSession(ip, false)
  }

  async login(body: unknown, ip: string): Promise<Login> {
    const record = this.requireRecord()
    const { username, password, remember = false } = parse(loginBody, body)
    // Always run one hash, so a wrong username takes as long as a wrong password.
    const known = sameUsername(username, record.username)
    const ok =
      passwordProblem(password) === null &&
      (await verifyPassword(password, known ? record.passwordHash : await this.dummy())) &&
      known
    if (!ok) {
      this.limits.failedLogin()
      logDiagnostic('auth_login_failed', { ip })
      throw new AuthError(401, 'wrong username or password')
    }

    const stale = needsRehash(record.passwordHash) || record.kek.params !== CURRENT_PARAMS
    if (stale || !this.dataKey) {
      const dataKey = await unlockDataKey(record, password)
      await this.unlock(dataKey)
      if (stale) {
        const next = { ...record, ...(await passwordFields(password, dataKey)), passwordChangedAt: record.passwordChangedAt }
        await saveRecord(this.dataDir, next).then(
          () => (this.record = next),
          (err: unknown) => console.warn(`could not upgrade the password hash: ${err instanceof Error ? err.message : err}`)
        )
      }
    }
    return this.startSession(ip, remember)
  }

  /** Rewraps the data key and ends every session. The caller gets a new one of the same kind. */
  async changePassword(body: unknown, login: Login, ip: string): Promise<Login> {
    const record = this.requireRecord()
    const { current, next } = parse(passwordBody, body)
    await this.checkPassword(current, record)
    const problem = passwordProblem(next)
    if (problem) throw new AuthError(400, problem)
    const dataKey = this.dataKey ?? (await unlockDataKey(record, current))
    const nextRecord = { ...record, ...(await passwordFields(next, dataKey)) }
    await saveRecord(this.dataDir, nextRecord)
    this.record = nextRecord
    await this.sessions.clear()
    logDiagnostic('auth_password_changed', { ip })
    const kept = Boolean(login.session.wrappedDataKey)
    return this.sessions.create(kept ? { dataKey } : undefined)
  }

  async logout(login: Login): Promise<void> {
    await this.sessions.delete(login.session.key)
  }

  stop(): void {
    this.sessions.stop()
  }

  private async startSession(ip: string, remember: boolean): Promise<Login> {
    const login = await this.sessions.create(remember && this.dataKey ? { dataKey: this.dataKey } : undefined)
    this.logins = [{ at: new Date(login.session.createdAt).toISOString(), ip }, ...this.logins].slice(0, 5)
    logDiagnostic('auth_login', { ip, kept: remember })
    return login
  }

  private async unlock(dataKey: Buffer): Promise<void> {
    if (this.dataKey) return
    await this.onUnlock?.(dataKey)
    this.dataKey = dataKey
  }

  private requireRecord(): AuthRecord {
    if (!this.record) throw new AuthError(409, 'set up an account first')
    return this.record
  }

  private async checkPassword(password: string, record: AuthRecord): Promise<void> {
    if (passwordProblem(password) !== null || !(await verifyPassword(password, record.passwordHash))) {
      throw new AuthError(403, 'wrong password')
    }
  }

  private dummy(): Promise<string> {
    this.dummyHash ??= hashPassword(randomBytes(16).toString('hex'))
    return this.dummyHash
  }
}

export function sessionCookie(id: string, maxAgeSeconds: number, https: boolean): string {
  const name = https ? `${SECURE_COOKIE}=${id}; Secure` : `${COOKIE}=${id}`
  return `${name}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${maxAgeSeconds}`
}

export function readCookie(header: string | undefined, name: string): string | null {
  for (const part of header?.split(';') ?? []) {
    const [key, ...value] = part.trim().split('=')
    if (key === name) return value.join('=')
  }
  return null
}

/** Compares in constant time, whatever the lengths. */
export function sameSecret(a: string, b: string): boolean {
  const digest = (value: string) => createHash('sha256').update(value).digest()
  return timingSafeEqual(digest(a), digest(b))
}

function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  const result = schema.safeParse(body)
  if (!result.success) throw new AuthError(400, 'bad request body')
  return result.data
}
