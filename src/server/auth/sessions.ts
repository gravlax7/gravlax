import { createHash, createHmac, hkdfSync, randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { writeFileAtomic } from '@main/core/appdata/writeFileAtomic'
import { unwrapKey, wrapKey } from './secrets'

export interface Session {
  /** sha256 of the ID. The raw ID only lives in the browser's cookie. */
  key: string
  createdAt: number
  expiresAt: number
  /** "Keep me logged in" sessions only: the data key, wrapped with a key made from the session ID. */
  wrappedDataKey?: string
}

export const KEPT_TTL_MS = 30 * 24 * 3600_000
const SWEEP_MS = 60 * 60 * 1000

const fileSchema = z.object({
  version: z.literal(1),
  sessions: z.array(z.object({ idHash: z.string(), createdAt: z.number(), expiresAt: z.number(), wrappedDataKey: z.string() }))
})
type KeptEntry = z.infer<typeof fileSchema>['sessions'][number]

export function sessionsPath(dataDir: string): string {
  return join(dataDir, 'web-sessions.json')
}

/**
 * Login sessions. Normal ones live in memory and end when the server stops.
 * Kept ones also go to `web-sessions.json`, so they last across restarts.
 */
export class SessionStore {
  private readonly sessions = new Map<string, Session>()
  private readonly sweeper: NodeJS.Timeout
  private writing = Promise.resolve()

  private constructor(
    private readonly dataDir: string,
    private readonly ttlMs: number,
    private readonly now: () => number
  ) {
    this.sweeper = setInterval(() => this.sweep(), SWEEP_MS).unref()
  }

  static async open(dataDir: string, ttlMs: number, now: () => number = Date.now): Promise<SessionStore> {
    const store = new SessionStore(dataDir, ttlMs, now)
    for (const entry of await readKept(dataDir)) {
      if (entry.expiresAt <= now()) continue
      const { idHash: key, createdAt, expiresAt, wrappedDataKey } = entry
      store.sessions.set(key, { key, createdAt, expiresAt, wrappedDataKey })
    }
    return store
  }

  /** A kept session needs the data key, which it stores wrapped. */
  async create(kept?: { dataKey: Buffer }): Promise<{ id: string; session: Session }> {
    const id = randomBytes(32).toString('base64url')
    const now = this.now()
    const session: Session = { key: hashId(id), createdAt: now, expiresAt: now + (kept ? KEPT_TTL_MS : this.ttlMs) }
    if (kept) session.wrappedDataKey = wrapKey(kept.dataKey, sessionKey(id))
    this.sessions.set(session.key, session)
    if (kept) await this.persist()
    return { id, session }
  }

  get(id: string): Session | null {
    const session = this.sessions.get(hashId(id))
    if (!session) return null
    if (session.expiresAt <= this.now()) {
      void this.delete(session.key)
      return null
    }
    return session
  }

  async delete(key: string): Promise<void> {
    const kept = this.sessions.get(key)?.wrappedDataKey
    this.sessions.delete(key)
    if (kept) await this.persist()
  }

  /** Ends every session, kept ones included. */
  async clear(): Promise<void> {
    this.sessions.clear()
    await this.persist()
  }

  stop(): void {
    clearInterval(this.sweeper)
  }

  private sweep(): void {
    let keptGone = false
    for (const session of this.sessions.values()) {
      if (session.expiresAt > this.now()) continue
      keptGone ||= Boolean(session.wrappedDataKey)
      this.sessions.delete(session.key)
    }
    if (keptGone) void this.persist().catch(() => {})
  }

  /** Writes one at a time, each with the latest state. */
  private persist(): Promise<void> {
    const next = this.writing.then(() => {
      const sessions: KeptEntry[] = []
      for (const { key, createdAt, expiresAt, wrappedDataKey } of this.sessions.values()) {
        if (wrappedDataKey) sessions.push({ idHash: key, createdAt, expiresAt, wrappedDataKey })
      }
      return writeFileAtomic(sessionsPath(this.dataDir), `${JSON.stringify({ version: 1, sessions }, null, 2)}\n`)
    })
    this.writing = next.catch(() => {})
    return next
  }
}

/** The data key a kept session holds. Throws if the ID doesn't match. */
export function unwrapSessionKey(session: Session, id: string): Buffer {
  if (!session.wrappedDataKey) throw new Error('not a kept session')
  return unwrapKey(session.wrappedDataKey, sessionKey(id))
}

/** Nothing to store: the server can always compute it again from the cookie. */
export function csrfToken(id: string): string {
  return createHmac('sha256', id).update('csrf').digest('base64url')
}

function sessionKey(id: string): Buffer {
  return Buffer.from(hkdfSync('sha256', id, '', 'gravlax data key', 32))
}

function hashId(id: string): string {
  return createHash('sha256').update(id).digest('base64url')
}

async function readKept(dataDir: string): Promise<KeptEntry[]> {
  try {
    return fileSchema.parse(JSON.parse(await readFile(sessionsPath(dataDir), 'utf8'))).sessions
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') console.warn('web-sessions.json is damaged; kept logins are gone')
    return []
  }
}
