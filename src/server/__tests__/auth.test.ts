import { chmod, mkdtemp, readFile, realpath, rm, stat } from 'node:fs/promises'
import { createServer, get, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Handlers } from '@main/handlers'
import { EventHub } from '../events'
import { createRequestListener } from '../http'
import { Proxies } from '../auth/proxy'
import { hashPassword, needsRehash, passwordProblem, verifyPassword } from '../auth/password'
import { authPath, createRecordFile, loadRecord, newRecord, saveRecord, unlockDataKey } from '../auth/record'
import { Auth, COOKIE } from '../auth/routes'
import { RateLimits } from '../auth/rateLimit'
import { sessionsPath } from '../auth/sessions'

const PASSWORD = 'correct horse battery'

let dataDir: string
beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), 'gravlax-auth-'))
})
afterEach(async () => {
  await rm(dataDir, { recursive: true, force: true })
})

describe('password', () => {
  it('hashes and verifies', async () => {
    const hash = await hashPassword(PASSWORD)
    expect(hash).toMatch(/^\$argon2id\$v=19\$m=65536,t=3,p=1\$/)
    expect(await verifyPassword(PASSWORD, hash)).toBe(true)
    expect(await verifyPassword(`${PASSWORD}!`, hash)).toBe(false)
    expect(needsRehash(hash)).toBe(false)
  })

  it('needs 12 characters and at most 1024 bytes', () => {
    expect(passwordProblem('short')).toMatch(/12 characters/)
    // 12 code points, though more UTF-16 units and bytes.
    expect(passwordProblem('🐟'.repeat(12))).toBeNull()
    expect(passwordProblem('🐟'.repeat(11))).toMatch(/12 characters/)
    expect(passwordProblem('x'.repeat(1025))).toMatch(/1024 bytes/)
  })
})

describe('auth record', () => {
  it('loads each allowed mode and refuses one others can read', async () => {
    const { record } = await newRecord('owner', PASSWORD)
    await createRecordFile(dataDir, record)
    for (const mode of [0o600, 0o640, 0o400, 0o440]) {
      await chmod(authPath(dataDir), mode)
      expect(await loadRecord(dataDir)).toEqual(record)
    }
    await chmod(authPath(dataDir), 0o644)
    await expect(loadRecord(dataDir)).rejects.toThrow(/chmod 600/)
  })

  it('refuses to write a read-only file', async () => {
    const { record } = await newRecord('owner', PASSWORD)
    await createRecordFile(dataDir, record)
    await chmod(authPath(dataDir), 0o400)
    await expect(saveRecord(dataDir, record)).rejects.toThrow('auth file is read-only')
  })

  it('wraps the data key with the password', async () => {
    const { record, dataKey } = await newRecord('owner', PASSWORD)
    expect(await unlockDataKey(record, PASSWORD)).toEqual(dataKey)
    await expect(unlockDataKey(record, 'wrong password!')).rejects.toThrow()
  })
})

describe('auth routes', () => {
  let server: Server
  let base: string
  let auth: Auth

  async function start(trustedProxies: string[] = []): Promise<void> {
    auth = await Auth.open(dataDir, 60_000)
    server = createServer(
      createRequestListener({
        backend: { handlers: { 'workspace:clear': async () => {} } as unknown as Handlers, resolveWorkspaceFile: async () => '', torrentPath: () => null },
        events: new EventHub(),
        allowedHosts: ['127.0.0.1'],
      proxies: new Proxies(trustedProxies),
        auth,
        logPath: async () => ''
      })
    )
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  }

  afterEach(() => {
    auth?.stop()
    server?.close()
  })

  function post(path: string, body: unknown, headers: Record<string, string> = {}) {
    return fetch(`${base}${path}`, {
      method: 'POST',
      headers: { Origin: base, 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body)
    })
  }

  async function me(cookie?: string) {
    return (await fetch(`${base}/api/auth/me`, { headers: cookie ? { Cookie: cookie } : {} })).json()
  }

  function cookieOf(response: Response): string {
    return response.headers.get('set-cookie')!.split(';')[0]!
  }

  async function loggedIn(): Promise<{ cookie: string; csrf: string }> {
    await createRecordFile(dataDir, (await newRecord('Owner', PASSWORD)).record)
    await start()
    const response = await post('/api/auth/login', { username: 'owner', password: PASSWORD })
    expect(response.status).toBe(200)
    const body = (await response.json()) as { csrfToken: string }
    return { cookie: cookieOf(response), csrf: body.csrfToken }
  }

  it('sets up the account with the token, once', async () => {
    await start()
    expect(await me()).toEqual({ state: 'setup', devNoAuth: false })
    const body = { setupToken: auth.setupToken, username: 'owner', password: PASSWORD }

    expect((await post('/api/auth/bootstrap', { ...body, setupToken: 'nope' })).status).toBe(403)
    expect((await post('/api/auth/bootstrap', { ...body, password: 'short' })).status).toBe(400)

    const [a, b] = await Promise.all([post('/api/auth/bootstrap', body), post('/api/auth/bootstrap', body)])
    expect([a.status, b.status].sort()).toEqual([200, 409])
    const winner = a.status === 200 ? a : b
    expect(cookieOf(winner)).toMatch(new RegExp(`^${COOKIE}=`))
    expect(winner.headers.get('set-cookie')).toMatch(/HttpOnly; Path=\/; SameSite=Lax/)
    expect(await me(cookieOf(winner))).toMatchObject({ state: 'ok', username: 'owner' })

    expect((await post('/api/auth/bootstrap', body)).status).toBe(404)
    expect(JSON.parse(await readFile(authPath(dataDir), 'utf8'))).toMatchObject({ username: 'owner', browseRoots: [] })
  })

  it('gives the same reply for a wrong username and a wrong password', async () => {
    await createRecordFile(dataDir, (await newRecord('owner', PASSWORD)).record)
    await start()
    expect(await me()).toEqual({ state: 'login', devNoAuth: false })
    const wrongUser = await post('/api/auth/login', { username: 'someone', password: PASSWORD })
    const wrongPassword = await post('/api/auth/login', { username: 'owner', password: 'not the password' })
    expect(wrongUser.status).toBe(401)
    expect(wrongPassword.status).toBe(401)
    expect(await wrongUser.json()).toEqual(await wrongPassword.json())
  })

  it('upgrades an old hash on login', async () => {
    const { record } = await newRecord('owner', PASSWORD)
    await createRecordFile(dataDir, { ...record, passwordHash: await hashPassword(PASSWORD, 'm=8192,t=1,p=1') })
    await start()
    expect((await post('/api/auth/login', { username: 'owner', password: PASSWORD })).status).toBe(200)
    expect(needsRehash((await loadRecord(dataDir))!.passwordHash)).toBe(false)
  })

  it('needs a session for the API, and a CSRF token to post', async () => {
    const { cookie, csrf } = await loggedIn()
    expect((await fetch(`${base}/api/events`)).status).toBe(401)
    expect((await post('/api/invoke/workspace:clear', [])).status).toBe(401)
    expect((await post('/api/invoke/workspace:clear', [], { Cookie: cookie })).status).toBe(403)
    expect((await post('/api/invoke/workspace:clear', [], { Cookie: cookie, 'X-Csrf-Token': 'nope' })).status).toBe(403)
    expect((await post('/api/invoke/workspace:clear', [], { Cookie: cookie, 'X-Csrf-Token': csrf })).status).toBe(200)
  })

  it('refuses another origin and another host name', async () => {
    const { cookie, csrf } = await loggedIn()
    const headers = { Cookie: cookie, 'X-Csrf-Token': csrf }
    expect((await post('/api/invoke/workspace:clear', [], { ...headers, Origin: 'http://evil.example' })).status).toBe(403)
    expect((await post('/api/auth/login', { username: 'owner', password: PASSWORD }, { Origin: 'http://evil.example' })).status).toBe(403)
    // A DNS rebinding request carries the attacker's host name.
    // fetch() won't let us set Host, so use node:http.
    const status = await new Promise<number | undefined>((resolve, reject) => {
      get(`${base}/api/auth/me`, { headers: { Host: 'evil.example' } }, (res) => {
        res.resume()
        resolve(res.statusCode)
      }).on('error', reject)
    })
    expect(status).toBe(421)
  })

  it('logs out', async () => {
    const { cookie, csrf } = await loggedIn()
    const response = await post('/api/auth/logout', {}, { Cookie: cookie, 'X-Csrf-Token': csrf })
    expect(response.status).toBe(200)
    expect(response.headers.get('set-cookie')).toMatch(/Max-Age=0/)
    expect(await me(cookie)).toEqual({ state: 'login', devNoAuth: false })
  })

  it('changes the browse roots only with the password', async () => {
    const { cookie, csrf } = await loggedIn()
    const headers = { Cookie: cookie, 'X-Csrf-Token': csrf }
    const body = { password: PASSWORD, browseRoots: [dataDir], unrestricted: false }
    expect((await post('/api/auth/roots', body)).status).toBe(401)
    expect((await post('/api/auth/roots', { ...body, password: 'not the password' }, headers)).status).toBe(403)
    expect((await post('/api/auth/roots', { ...body, browseRoots: [join(dataDir, 'nope')] }, headers)).status).toBe(400)
    const response = await post('/api/auth/roots', body, headers)
    expect(response.status).toBe(200)
    const roots = { browseRoots: [await realpath(dataDir)], unrestricted: false }
    expect(await response.json()).toMatchObject({ roots })
    expect(auth.roots).toEqual(roots)
    expect(await loadRecord(dataDir)).toMatchObject(roots)
  })

  it('keeps a "remember me" session across a restart, storing only hashes', async () => {
    await createRecordFile(dataDir, (await newRecord('owner', PASSWORD)).record)
    await start()
    const response = await post('/api/auth/login', { username: 'owner', password: PASSWORD, remember: true })
    expect(response.headers.get('set-cookie')).toMatch(/Max-Age=2592000/)
    const cookie = cookieOf(response)
    expect(await readFile(sessionsPath(dataDir), 'utf8')).not.toContain(cookie.split('=')[1])
    expect((await stat(sessionsPath(dataDir))).mode & 0o777).toBe(0o600)

    // After a restart the kept session still works, and hands over the data key.
    auth.stop()
    server.close()
    await start()
    const onUnlock = vi.fn(async (_key: Buffer) => {})
    auth.onUnlock = onUnlock
    const reply = (await me(cookie)) as { state: string; csrfToken: string }
    expect(reply.state).toBe('ok')
    expect(onUnlock).toHaveBeenCalledWith(await unlockDataKey((await loadRecord(dataDir))!, PASSWORD))

    await post('/api/auth/logout', {}, { Cookie: cookie, 'X-Csrf-Token': reply.csrfToken })
    expect(JSON.parse(await readFile(sessionsPath(dataDir), 'utf8')).sessions).toEqual([])
  })

  it('changes the password, ends every session and keeps the caller logged in', async () => {
    const { cookie, csrf } = await loggedIn()
    const dataKey = await unlockDataKey((await loadRecord(dataDir))!, PASSWORD)
    const other = cookieOf(await post('/api/auth/login', { username: 'owner', password: PASSWORD, remember: true }))
    const headers = { Cookie: cookie, 'X-Csrf-Token': csrf }
    const next = 'a brand new password'
    expect((await post('/api/auth/password', { current: 'not the password', next })).status).toBe(401)
    expect((await post('/api/auth/password', { current: 'not the password', next }, headers)).status).toBe(403)
    expect((await post('/api/auth/password', { current: PASSWORD, next: 'short' }, headers)).status).toBe(400)

    const response = await post('/api/auth/password', { current: PASSWORD, next }, headers)
    expect(response.status).toBe(200)
    expect(await me(cookie)).toMatchObject({ state: 'login' })
    expect(await me(other)).toMatchObject({ state: 'login' })
    expect(await me(cookieOf(response))).toMatchObject({ state: 'ok' })
    expect(JSON.parse(await readFile(sessionsPath(dataDir), 'utf8')).sessions).toEqual([])

    const record = (await loadRecord(dataDir))!
    await expect(unlockDataKey(record, PASSWORD)).rejects.toThrow()
    expect(await unlockDataKey(record, next)).toEqual(dataKey)
  })

  it('reads forwarded headers only from a trusted proxy', async () => {
    await createRecordFile(dataDir, (await newRecord('owner', PASSWORD)).record)
    const forwarded = { 'X-Forwarded-For': '203.0.113.9, 10.0.0.1', 'X-Forwarded-Proto': 'https' }
    const login = { username: 'owner', password: PASSWORD }

    await start()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const direct = await post('/api/auth/login', login, forwarded)
    warn.mockRestore()
    expect(direct.headers.get('set-cookie')).toMatch(new RegExp(`^${COOKIE}=`))
    expect(await direct.json()).toMatchObject({ logins: [{ ip: '127.0.0.1' }] })
    auth.stop()
    server.close()

    await start(['127.0.0.1', '10.0.0.0/8'])
    const https = { ...forwarded, Origin: base.replace('http:', 'https:') }
    expect((await post('/api/auth/login', login, forwarded)).status).toBe(403)
    const proxied = await post('/api/auth/login', login, https)
    expect(proxied.headers.get('set-cookie')).toMatch(/^__Host-gravlax=[^;]+; Secure; HttpOnly/)
    expect(await proxied.json()).toMatchObject({ logins: [{ ip: '203.0.113.9' }] })
  })

  it('allows 10 auth tries per 5 minutes per client', async () => {
    await createRecordFile(dataDir, (await newRecord('owner', PASSWORD)).record)
    await start()
    for (let i = 0; i < 10; i++) {
      expect((await post('/api/auth/login', { username: 'owner', password: 'not the password' })).status).toBe(401)
    }
    const response = await post('/api/auth/login', { username: 'owner', password: PASSWORD })
    expect(response.status).toBe(429)
    expect(Number(response.headers.get('retry-after'))).toBeGreaterThan(0)
  })

  it('sends the security headers', async () => {
    await start()
    const response = await fetch(`${base}/api/auth/me`)
    expect(response.headers.get('content-security-policy')).toContain("frame-ancestors 'none'")
    expect(response.headers.get('x-frame-options')).toBe('DENY')
    expect(response.headers.get('x-content-type-options')).toBe('nosniff')
    expect(response.headers.get('cache-control')).toBe('no-store')
  })
})

describe('RateLimits', () => {
  it('closes login for everyone after 100 failures an hour', () => {
    let now = 0
    const limits = new RateLimits(() => now)
    for (let i = 0; i < 100; i++) limits.failedLogin()
    expect(() => limits.check('/api/auth/login', '198.51.100.1')).toThrow(/failed logins/)
    expect(() => limits.check('/api/auth/me', '198.51.100.1')).not.toThrow()
    now += 3600_000
    expect(() => limits.check('/api/auth/login', '198.51.100.1')).not.toThrow()
  })

  it('allows 600 other requests a minute, and never counts static files, /api/file or /api/events', () => {
    const limits = new RateLimits(() => 0)
    for (let i = 0; i < 1000; i++) for (const path of ['/', '/api/file', '/api/events']) limits.check(path, 'a')
    for (let i = 0; i < 600; i++) limits.check('/api/invoke/upload:getState', 'a')
    expect(() => limits.check('/api/invoke/upload:getState', 'a')).toThrow(/too many/)
    expect(() => limits.check('/api/invoke/upload:getState', 'b')).not.toThrow()
  })
})

describe('session expiry', () => {
  it('ends a session after its lifetime', async () => {
    let now = 1_000
    const auth = await Auth.open(dataDir, 60_000, () => now)
    const { id } = await auth.sessions.create()
    expect(auth.sessions.get(id)).not.toBeNull()
    now += 60_000
    expect(auth.sessions.get(id)).toBeNull()
    auth.stop()
  })
})
