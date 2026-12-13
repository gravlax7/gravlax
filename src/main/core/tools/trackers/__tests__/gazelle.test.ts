import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  GAZELLE_USER_AGENT,
  GazelleClient,
  TrackerLoginError,
  TrackerRequestError,
  authHeaders,
  encodeSessionCookie,
  parseTorrentGroupIdFromUrl,
  resetTrackerClients,
  siteBudgetKey,
  usesApiKeyAuth
} from '../gazelle'
import { ORPHEUS_RATE_LIMITS, ORPHEUS_RELEASE_TYPES } from '../orpheus'
import { REDACTED_RATE_LIMITS, REDACTED_RELEASE_TYPES } from '../redacted'

afterEach(() => {
  resetTrackerClients()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function stubFetch(
  handler: (input: string, init?: RequestInit) => Promise<{
    status: number
    url?: string
    text: string
    headers?: Record<string, string>
  }>
): void {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init?: RequestInit) => {
      const result = await handler(input, init)
      return {
        status: result.status,
        ok: result.status >= 200 && result.status < 300,
        url: result.url ?? input,
        text: async () => result.text,
        headers: {
          get: (name: string) => result.headers?.[name] ?? null,
          getSetCookie: () => []
        }
      }
    })
  )
}

function client(overrides: Partial<ConstructorParameters<typeof GazelleClient>[0]> = {}) {
  return new GazelleClient({
    siteUrl: 'example.test',
    announceUrl: 'announce.example.test',
    apiKey: '',
    sessionCookie: 'sess',
    releaseTypes: REDACTED_RELEASE_TYPES,
    rateLimits: REDACTED_RATE_LIMITS,
    timeoutMs: 5000,
    ...overrides
  })
}

function okIndex(): { status: number; text: string } {
  return {
    status: 200,
    text: JSON.stringify({
      status: 'success',
      response: { authkey: 'ak', passkey: 'pk' }
    })
  }
}

describe('authHeaders', () => {
  it('prefers API key when requested', () => {
    expect(
      authHeaders({
        apiKey: 'key',
        sessionCookie: 'cookie',
        preferApiKey: true,
        userAgent: 'test-client/1.0'
      })
    ).toMatchObject({ Authorization: 'key' })
  })

  it('uses session cookie when API key not preferred or missing', () => {
    expect(
      authHeaders({
        apiKey: '',
        sessionCookie: 'cookie',
        preferApiKey: true,
        userAgent: 'test-client/1.0'
      }).Cookie
    ).toBe('session=cookie')
    expect(
      authHeaders({
        apiKey: 'key',
        sessionCookie: 'cookie',
        preferApiKey: false,
        userAgent: 'test-client/1.0'
      }).Cookie
    ).toBe('session=cookie')
  })

  it('percent-encodes base64 padding and does not double-encode', () => {
    expect(
      authHeaders({
        apiKey: '',
        sessionCookie: 'abc+def/ghi==',
        preferApiKey: false,
        userAgent: 'test-client/1.0'
      }).Cookie
    ).toBe('session=abc%2Bdef%2Fghi%3D%3D')
    expect(
      authHeaders({
        apiKey: '',
        sessionCookie: 'abc%2Bdef%2Fghi%3D%3D',
        preferApiKey: false,
        userAgent: 'test-client/1.0'
      }).Cookie
    ).toBe('session=abc%2Bdef%2Fghi%3D%3D')
  })
})

describe('encodeSessionCookie', () => {
  it('encodes padding and leaves already-encoded values stable', () => {
    expect(encodeSessionCookie('token==')).toBe('token%3D%3D')
    expect(encodeSessionCookie('token%3D%3D')).toBe('token%3D%3D')
    expect(encodeSessionCookie('plain')).toBe('plain')
  })
})

describe('GazelleClient', () => {
  it('forces HTTPS when given an old HTTP tracker URL', () => {
    expect(client({ siteUrl: 'http://example.test/path' }).siteUrl).toBe(
      'https://example.test'
    )
  })
})

describe('parseTorrentGroupIdFromUrl', () => {
  it('extracts id query param', () => {
    expect(parseTorrentGroupIdFromUrl('https://example.test/torrents.php?id=42&foo=1')).toBe(42)
    expect(parseTorrentGroupIdFromUrl('https://example.test/torrents.php?torrentid=9')).toBeNull()
  })
})

describe('GazelleClient', () => {
  it('authenticates via index and builds HTTPS URLs from hosts', async () => {
    const calls: Array<{ url: string; headers: Headers | Record<string, string> | undefined }> = []
    stubFetch(async (input, init) => {
      calls.push({ url: input, headers: init?.headers as Headers })
      return {
        status: 200,
        text: JSON.stringify({
          status: 'success',
          response: { authkey: 'ak', passkey: 'pk' }
        })
      }
    })

    const c = client({ apiKey: 'api-key', sessionCookie: '' })
    const info = await c.authenticate()
    expect(info.passkey).toBe('pk')
    expect(c.siteUrl).toBe('https://example.test')
    expect(c.announceUrl).toBe('https://announce.example.test')
    expect(c.announce).toBe('https://announce.example.test/pk/announce')
    expect(calls[0]?.url).toContain('https://example.test/ajax.php')
    expect(calls[0]?.url).toContain('action=index')
    const headers = new Headers(calls[0]?.headers)
    expect(headers.get('Authorization')).toBe('api-key')
    expect(headers.get('User-Agent')).toBe(GAZELLE_USER_AGENT)
  })

  it('drops an old announce passkey path before adding the current passkey', async () => {
    stubFetch(async () => okIndex())
    const c = client({ announceUrl: 'https://announce.example.test/old-passkey/announce' })

    await c.authenticate()

    expect(c.announce).toBe('https://announce.example.test/pk/announce')
  })

  it('throws TrackerRequestError on failed envelope', async () => {
    stubFetch(async () => ({
      status: 200,
      text: JSON.stringify({ status: 'failure', error: 'bad search' })
    }))
    const c = client({ apiKey: 'k' })
    await expect(c.browse({ searchstr: 'x' })).rejects.toBeInstanceOf(TrackerRequestError)
  })

  it('throws TrackerLoginError on 401', async () => {
    stubFetch(async () => ({
      status: 401,
      text: JSON.stringify({ error: 'invalid key' })
    }))
    const c = client({ apiKey: 'bad' })
    await expect(c.authenticate()).rejects.toBeInstanceOf(TrackerLoginError)
  })

  it('throws TrackerLoginError on a failed session envelope', async () => {
    stubFetch(async () => ({
      status: 200,
      text: JSON.stringify({ status: 'failure', error: 'expired session' })
    }))
    const c = client({ apiKey: '', sessionCookie: 'stale' })
    await expect(c.checkAuthentication('session')).rejects.toMatchObject({
      name: 'TrackerLoginError',
      message: 'expired session'
    })
  })

  it('throws TrackerLoginError when the tracker returns a login page', async () => {
    stubFetch(async () => ({
      status: 200,
      text: '<html><form id="login"><input name="username"><input type="password"></form></html>',
      headers: { 'content-type': 'text/html' }
    }))
    const c = client({ apiKey: '', sessionCookie: 'stale' })
    await expect(c.checkAuthentication('session')).rejects.toBeInstanceOf(TrackerLoginError)
  })

  it('resolves torrent group id from redirected URL', async () => {
    stubFetch(async (input) => {
      if (input.includes('action=index')) {
        return {
          status: 200,
          text: JSON.stringify({
            status: 'success',
            response: { authkey: 'ak', passkey: 'pk' }
          })
        }
      }
      return {
        status: 200,
        url: 'https://example.test/torrents.php?id=99',
        text: '<html></html>'
      }
    })
    const c = client()
    await expect(c.torrentGroupIdFromTorrentId(7)).resolves.toBe(99)
  })

  it('uses cookie auth for non-ajax page requests', async () => {
    const calls: Array<{ url: string; auth?: string | null; cookie?: string | null }> = []
    stubFetch(async (input, init) => {
      const headers = new Headers(init?.headers)
      calls.push({
        url: input,
        auth: headers.get('Authorization'),
        cookie: headers.get('Cookie')
      })
      if (input.includes('action=index')) {
        return {
          status: 200,
          text: JSON.stringify({
            status: 'success',
            response: { authkey: 'ak', passkey: 'pk' }
          })
        }
      }
      return {
        status: 200,
        url: 'https://example.test/torrents.php?id=1',
        text: 'ok'
      }
    })

    const c = client({ apiKey: 'key', sessionCookie: 'sess' })
    await c.torrentGroupIdFromTorrentId(1)
    const pageCall = calls.find((c) => c.url.includes('torrents.php?torrentid='))
    expect(pageCall?.auth).toBeNull()
    expect(pageCall?.cookie).toBe('session=sess')
  })

  it('checks log via pastelog POST', async () => {
    const calls: Array<{ url: string; method?: string; body?: FormData }> = []
    stubFetch(async (input, init) => {
      calls.push({ url: input, method: init?.method, body: init?.body as FormData | undefined })
      if (input.includes('action=index')) {
        return {
          status: 200,
          text: JSON.stringify({
            status: 'success',
            response: { authkey: 'ak', passkey: 'pk' }
          })
        }
      }
      return {
        status: 200,
        text: JSON.stringify({
          status: 'success',
          response: {
            score: 59,
            issues: ['Test and copy was not used (-20 points)'],
            ripper: 'EAC',
            checksum: 'checksum_invalid'
          }
        })
      }
    })

    const c = client({ apiKey: 'key' })
    const result = await c.checkLog({ pastelog: 'Exact Audio Copy V1.0' })
    expect(result.score).toBe(59)
    expect(result.issues).toEqual(['Test and copy was not used (-20 points)'])
    expect(result.ripper).toBe('EAC')
    expect(result.checksum).toBe('checksum_invalid')

    const logCall = calls.find((call) => String(call.url).includes('action=logchecker'))
    expect(logCall?.method).toBe('POST')
    expect(logCall?.body).toBeInstanceOf(FormData)
    expect(logCall?.body?.get('pastelog')).toBe('Exact Audio Copy V1.0')
  })

  it('prefers uploaded log file over pastelog', async () => {
    let body: FormData | undefined
    stubFetch(async (input, init) => {
      if (input.includes('action=index')) {
        return {
          status: 200,
          text: JSON.stringify({
            status: 'success',
            response: { authkey: 'ak', passkey: 'pk' }
          })
        }
      }
      body = init?.body as FormData | undefined
      return {
        status: 200,
        text: JSON.stringify({
          status: 'success',
          response: { score: 100, issues: [] }
        })
      }
    })

    const c = client({ apiKey: 'key' })
    await c.checkLog({
      pastelog: 'ignored',
      log: { data: new TextEncoder().encode('log contents'), filename: 'disc.log' }
    })
    expect(body?.get('pastelog')).toBeNull()
    const file = body?.get('log')
    expect(file).toBeTruthy()
    expect(typeof file === 'object' && file !== null && 'name' in file && file.name).toBe('disc.log')
  })

  it('rejects checkLog without pastelog or file', async () => {
    const c = client({ apiKey: 'key' })
    await expect(c.checkLog({ pastelog: '' })).rejects.toBeInstanceOf(TrackerRequestError)
  })
})

describe('release types', () => {
  it('Orpheus includes Split and Demo with OPS ids', () => {
    expect(ORPHEUS_RELEASE_TYPES.Split).toBe(12)
    expect(ORPHEUS_RELEASE_TYPES.Demo).toBe(10)
    expect(REDACTED_RELEASE_TYPES.Demo).toBe(17)
    expect(REDACTED_RELEASE_TYPES.Split).toBeUndefined()
  })
})

describe('rate limits', () => {
  const browseOk = { status: 200, text: JSON.stringify({ status: 'success', response: { results: [] } }) }

  it('stops a queued request when its destination becomes unavailable', async () => {
    let allowed = true
    stubFetch(async () => ({ status: 200, text: JSON.stringify({ status: 'success', response: {} }) }))
    const c = client({
      apiKey: 'key',
      beforeRequest: () => {
        if (!allowed) throw new Error('Tracker is unavailable')
      },
      rateLimits: { windowMs: 40, maxRequests: { apiKey: 1, session: 1 } }
    })
    await c.apiCall('index')
    const pending = c.apiCall('index')
    allowed = false
    await expect(pending).rejects.toThrow('Tracker is unavailable')
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('uses RED and OPS documented limits', () => {
    expect(REDACTED_RATE_LIMITS).toEqual({ windowMs: 10_000, maxRequests: { session: 5, apiKey: 10 } })
    expect(ORPHEUS_RATE_LIMITS).toEqual({ windowMs: 10_000, maxRequests: { session: 5, apiKey: 5 } })
    expect(usesApiKeyAuth('key', true)).toBe(true)
    expect(usesApiKeyAuth('key', false)).toBe(false)
    expect(siteBudgetKey('https://www.example.test')).toBe('example.test')
    expect(siteBudgetKey('https://example.test')).toBe('example.test')
  })

  it('makes API key and session requests share one budget', async () => {
    vi.useFakeTimers()
    try {
      stubFetch(async () => okIndex())
      const limits = { windowMs: 10_000, maxRequests: { apiKey: 2, session: 2 } }
      const api = client({ apiKey: 'key', rateLimits: limits })
      const session = client({ rateLimits: limits })
      await api.apiCall('index')
      await session.apiCall('index')
      const pending = session.apiCall('index')
      await vi.advanceTimersByTimeAsync(5000)
      expect(fetch).toHaveBeenCalledTimes(2)
      await vi.advanceTimersByTimeAsync(6100)
      await pending
      expect(fetch).toHaveBeenCalledTimes(3)
    } finally {
      vi.useRealTimers()
    }
  })

  it('stops all requests to the site after a rate limit instead of retrying', async () => {
    stubFetch(async (input) => {
      if (input.includes('action=index')) return okIndex()
      return {
        status: 200,
        text: JSON.stringify({ status: 'failure', error: 'Rate limit exceeded' })
      }
    })
    const c = client({ apiKey: 'key' })
    await expect(c.browse({ searchstr: 'x' })).rejects.toThrow('Try again in 60 s')
    expect(fetch).toHaveBeenCalledTimes(2)
    await expect(c.checkAuthentication('session')).rejects.toThrow(/Rate limited/)
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('waits longer when Retry-After asks for it', async () => {
    stubFetch(async () => ({ status: 429, text: '', headers: { 'Retry-After': '120' } }))
    const c = client({ apiKey: 'key' })
    await expect(c.apiCall('index')).rejects.toThrow('Try again in 120 s')
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('never asks action=endpoint for RED', async () => {
    const calls: string[] = []
    stubFetch(async (input) => {
      calls.push(input)
      return okIndex()
    })
    const c = client({ apiKey: 'key', rateLimits: REDACTED_RATE_LIMITS })
    await c.checkAuthentication('api')
    expect(calls.some((url) => url.includes('action=endpoint'))).toBe(false)
  })

  it('does not mistake a response that mentions rate limits for one', async () => {
    const text = JSON.stringify({ status: 'success', response: { results: [{ groupName: 'Rate Limit' }] } })
    stubFetch(async (input) => (input.includes('action=index') ? okIndex() : { status: 200, text }))
    const c = client({ apiKey: 'key' })
    await expect(c.browse({ searchstr: 'x' })).resolves.toEqual({ results: [{ groupName: 'Rate Limit' }] })
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('reuses the account from a health check instead of calling index again', async () => {
    stubFetch(async (input) => (input.includes('action=index') ? okIndex() : browseOk))
    await client({ apiKey: 'key' }).checkAuthentication('api')
    const c = client({ apiKey: 'key' })
    await c.browse({ searchstr: 'x' })
    expect(c.announce).toBe('https://announce.example.test/pk/announce')
    expect(fetch).toHaveBeenCalledTimes(2)
  })
})
