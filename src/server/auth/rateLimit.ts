import { logDiagnostic } from '@main/core/diagnosticLog'
import { AuthError } from './errors'

const MINUTE = 60_000

/** Counts hits per key in fixed windows, in memory. */
class Window {
  private readonly hits = new Map<string, { count: number; resetAt: number }>()

  constructor(
    private readonly limit: number,
    private readonly ms: number,
    private readonly now: () => number
  ) {}

  /** Counts one hit. `wait` is the seconds left when over the limit, else 0; `first` marks the first hit over it. */
  hit(key: string): { wait: number; first: boolean } {
    const now = this.now()
    if (this.hits.size > 10_000) this.prune(now)
    let entry = this.hits.get(key)
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + this.ms }
      this.hits.set(key, entry)
    }
    entry.count += 1
    const over = entry.count > this.limit
    return { wait: over ? Math.ceil((entry.resetAt - now) / 1000) : 0, first: entry.count === this.limit + 1 }
  }

  /** Like `hit`, without counting. */
  wait(key: string): number {
    const entry = this.hits.get(key)
    const now = this.now()
    return entry && entry.resetAt > now && entry.count >= this.limit ? Math.ceil((entry.resetAt - now) / 1000) : 0
  }

  private prune(now: number): void {
    for (const [key, entry] of this.hits) if (entry.resetAt <= now) this.hits.delete(key)
  }
}

/** Routes that try a password or a token. */
export const AUTH_ROUTES = new Set(['/api/auth/login', '/api/auth/bootstrap', '/api/auth/password', '/api/auth/roots'])

/**
 * Per client IP: 10 auth tries per 5 minutes and 600 other requests per minute.
 * On top of that, 100 failed logins an hour from all IPs together close login
 * for everyone until the hour is up.
 */
export class RateLimits {
  private readonly auth: Window
  private readonly other: Window
  private readonly failures: Window

  constructor(now: () => number = Date.now) {
    this.auth = new Window(10, 5 * MINUTE, now)
    this.other = new Window(600, MINUTE, now)
    this.failures = new Window(100, 60 * MINUTE, now)
  }

  /** Throws a 429 when the client is over its limit. Static files, `/api/file` and `/api/events` are free. */
  check(path: string, ip: string): void {
    if (!path.startsWith('/api/') || path === '/api/file' || path === '/api/events') return
    const closed = path === '/api/auth/login' ? this.failures.wait('all') : 0
    if (closed > 0) throw new AuthError(429, 'too many failed logins; try again later', closed)
    const bucket = AUTH_ROUTES.has(path) ? 'auth' : 'other'
    const { wait, first } = (bucket === 'auth' ? this.auth : this.other).hit(ip)
    if (wait === 0) return
    // Once per window, so a flood can't fill the log.
    if (first) logDiagnostic('auth_rate_limited', { ip, bucket })
    throw new AuthError(429, 'too many requests; try again later', wait)
  }

  failedLogin(): void {
    const open = this.failures.wait('all') === 0
    this.failures.hit('all')
    if (open && this.failures.wait('all') > 0) logDiagnostic('auth_rate_limited', { bucket: 'failed logins' })
  }
}
