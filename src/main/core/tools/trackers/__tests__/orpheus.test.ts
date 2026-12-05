import { afterEach, describe, expect, it, vi } from 'vitest'
import { TrackerLoginError, resetTrackerClients } from '../gazelle'
import { ORPHEUS_RATE_LIMITS, ORPHEUS_RELEASE_TYPES, OrpheusClient } from '../orpheus'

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

function client(overrides: Partial<ConstructorParameters<typeof OrpheusClient>[0]> = {}) {
  return new OrpheusClient({
    siteUrl: 'orpheus.example',
    announceUrl: 'announce.orpheus.example',
    apiKey: '',
    sessionCookie: 'sess',
    releaseTypes: ORPHEUS_RELEASE_TYPES,
    rateLimits: ORPHEUS_RATE_LIMITS,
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

describe('Orpheus credit budget', () => {
  it('fetches endpoint catalog once per hour, maps aliases, and refreshes after expiry', async () => {
    vi.useFakeTimers()
    try {
      let balance = 60_000
      let ttl = 60
      let total = 0
      const spend = (cost: number) => {
        balance -= cost
        total++
      }
      stubFetch(async (input) => {
        if (input.includes('action=endpoint')) {
          spend(500)
          return {
            status: 200,
            text: JSON.stringify({
              status: 'success',
              response: [
                { endpoint: 'endpoint', alias: [], cost: 500, need_token: false },
                { endpoint: 'index', alias: [], cost: 1000, need_token: false },
                { endpoint: 'torrentgroup', alias: ['torrent_group'], cost: 5000, need_token: false }
              ],
              info: { balance, ttl, total, overshoot: 0 }
            })
          }
        }
        if (input.includes('action=index')) {
          spend(1000)
          return {
            status: 200,
            text: JSON.stringify({
              status: 'success',
              response: { authkey: 'ak', passkey: 'pk' },
              info: { balance, ttl, total, overshoot: 0 }
            })
          }
        }
        spend(5000)
        return {
          status: 200,
          text: JSON.stringify({
            status: 'success',
            response: { group: {} },
            info: { balance, ttl, total, overshoot: 0 }
          })
        }
      })

      const c = client({ apiKey: 'key' })
      await c.torrentGroup(1)
      await c.apiCall('torrent_group', { id: 2 })
      expect(fetch).toHaveBeenCalledTimes(4) // endpoint + index + torrentgroup + torrent_group

      // Cached within 1 hour: no second endpoint fetch.
      await vi.advanceTimersByTimeAsync(59 * 60 * 1000 + 55_000)
      balance = 200
      ttl = 20
      total = 1
      await c.apiCall('torrent_group', { id: 3 }) // returns balance=200, ttl=20
      expect(fetch).toHaveBeenCalledTimes(5)

      // 6 s later: 1-hour catalog has expired while 15 s remain in the 20 s window.
      // Refreshing endpoint (cost 500 > 200) must wait for the window reset.
      await vi.advanceTimersByTimeAsync(6000)
      const afterExpiry = c.apiCall('torrent_group', { id: 4 })
      await vi.advanceTimersByTimeAsync(5000)
      expect(fetch).toHaveBeenCalledTimes(5)
      balance = 60_000
      ttl = 60
      total = 0
      await vi.advanceTimersByTimeAsync(11_100)
      await afterExpiry
      expect(fetch).toHaveBeenCalledTimes(7) // refreshed endpoint + torrent_group
    } finally {
      vi.useRealTimers()
    }
  })

  it('allows spending down to balance 0 and waits ttl + 1s before the next call', async () => {
    vi.useFakeTimers()
    try {
      let balance = 60_000
      const ttl = 30
      stubFetch(async (input) => {
        if (input.includes('action=endpoint')) {
          balance = 10_000
          return {
            status: 200,
            text: JSON.stringify({
              status: 'success',
              response: [
                { endpoint: 'endpoint', alias: [], cost: 500, need_token: false },
                { endpoint: 'index', alias: [], cost: 1000, need_token: false },
                { endpoint: 'browse', alias: [], cost: 10_000, need_token: false }
              ],
              info: { balance, ttl, total: 1, overshoot: 0 }
            })
          }
        }
        if (input.includes('action=index')) {
          return {
            status: 200,
            text: JSON.stringify({
              status: 'success',
              response: { authkey: 'ak', passkey: 'pk' },
              info: { balance: 10_000, ttl, total: 2, overshoot: 0 }
            })
          }
        }
        balance -= 10_000
        return {
          status: 200,
          text: JSON.stringify({
            status: 'success',
            response: { results: [] },
            info: { balance, ttl, total: 3, overshoot: 0 }
          })
        }
      })

      const c = client({ apiKey: 'key' })
      await c.browse({ searchstr: 'first' }) // brings balance to exactly 0 -> succeeds
      expect(fetch).toHaveBeenCalledTimes(3)

      const second = c.browse({ searchstr: 'second' })
      await vi.advanceTimersByTimeAsync(30_500)
      expect(fetch).toHaveBeenCalledTimes(3)
      balance = 60_000
      await vi.advanceTimersByTimeAsync(600)
      await second
      expect(fetch).toHaveBeenCalledTimes(4)
    } finally {
      vi.useRealTimers()
    }
  })

  it('serializes concurrent credit-budget calls and aborts queued callers cleanly', async () => {
    let releaseFirst!: () => void
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve
    })
    let markFirstStarted!: () => void
    const firstStarted = new Promise<void>((resolve) => {
      markFirstStarted = resolve
    })
    const started: string[] = []
    stubFetch(async (input) => {
      started.push(input)
      if (input.includes('action=endpoint')) {
        return {
          status: 200,
          text: JSON.stringify({
            status: 'success',
            response: [
              { endpoint: 'endpoint', alias: [], cost: 500, need_token: false },
              { endpoint: 'index', alias: [], cost: 1000, need_token: false },
              { endpoint: 'browse', alias: [], cost: 10_000, need_token: false }
            ],
            info: { balance: 59_500, ttl: 60, total: 1, overshoot: 0 }
          })
        }
      }
      if (input.includes('action=index')) {
        return {
          status: 200,
          text: JSON.stringify({
            status: 'success',
            response: { authkey: 'ak', passkey: 'pk' },
            info: { balance: 58_500, ttl: 60, total: 2, overshoot: 0 }
          })
        }
      }
      if (input.includes('searchstr=one')) {
        markFirstStarted()
        await firstGate
      }
      return {
        status: 200,
        text: JSON.stringify({
          status: 'success',
          response: { results: [] },
          info: { balance: 48_500, ttl: 60, total: 3, overshoot: 0 }
        })
      }
    })

    const c = client({ apiKey: 'key' })
    await c.authenticate()

    const one = c.browse({ searchstr: 'one' })
    const abortedController = new AbortController()
    const two = c.browse({ searchstr: 'two' }, abortedController.signal)
    const three = c.browse({ searchstr: 'three' })

    await firstStarted
    expect(started.filter((url) => url.includes('action=browse'))).toHaveLength(1)

    abortedController.abort()
    await expect(two).rejects.toMatchObject({ name: 'AbortError' })
    expect(started.filter((url) => url.includes('action=browse'))).toHaveLength(1)

    releaseFirst()
    await Promise.all([one, three])
    expect(started.filter((url) => url.includes('searchstr=two'))).toHaveLength(0)
    expect(started.filter((url) => url.includes('searchstr=three'))).toHaveLength(1)
  })

  it('shares one credit budget across subdomains of the same domain', async () => {
    vi.useFakeTimers()
    try {
      let balance = 60_000
      stubFetch(async (input) => {
        if (input.includes('action=endpoint')) {
          return {
            status: 200,
            text: JSON.stringify({
              status: 'success',
              response: [
                { endpoint: 'endpoint', alias: [], cost: 500, need_token: false },
                { endpoint: 'index', alias: [], cost: 10_000, need_token: false }
              ],
              info: { balance: 10_000, ttl: 20, total: 1, overshoot: 0 }
            })
          }
        }
        balance = 0
        return {
          status: 200,
          text: JSON.stringify({
            status: 'success',
            response: { authkey: 'ak', passkey: 'pk' },
            info: { balance, ttl: 20, total: 2, overshoot: 0 }
          })
        }
      })

      const root = client({ siteUrl: 'orpheus.example', apiKey: 'key' })
      const sub = client({ siteUrl: 'www.orpheus.example', apiKey: 'key' })
      await root.checkAuthentication('api')
      expect(fetch).toHaveBeenCalledTimes(2)

      const pending = sub.checkAuthentication('api')
      await vi.advanceTimersByTimeAsync(10_000)
      expect(fetch).toHaveBeenCalledTimes(2)
      await vi.advanceTimersByTimeAsync(11_100)
      await pending
      expect(fetch).toHaveBeenCalledTimes(3) // reused cached catalog + waited for shared balance
    } finally {
      vi.useRealTimers()
    }
  })

  it('falls back to window pacing only on a real non-auth JSON failure for action=endpoint', async () => {
    let failMode: '5xx' | 'network' | 'auth' | 'no-budget' = '5xx'
    stubFetch(async (input) => {
      if (input.includes('action=endpoint')) {
        if (failMode === '5xx') return { status: 502, text: 'bad gateway' }
        if (failMode === 'network') throw new TypeError('fetch failed')
        if (failMode === 'auth') return { status: 401, text: JSON.stringify({ error: 'invalid key' }) }
        return { status: 200, text: JSON.stringify({ status: 'failure', error: 'Invalid action' }) }
      }
      return okIndex()
    })

    const c = client({ apiKey: 'key' })
    await expect(c.checkAuthentication('api')).rejects.toThrow('server error 502')
    failMode = 'network'
    await expect(c.checkAuthentication('api')).rejects.toThrow('network request failed')
    failMode = 'auth'
    await expect(c.checkAuthentication('api')).rejects.toBeInstanceOf(TrackerLoginError)

    // Still in pending mode after transient/auth errors, so it asks action=endpoint again.
    failMode = 'no-budget'
    await expect(c.checkAuthentication('api')).resolves.toBeUndefined()
    await expect(c.checkAuthentication('session')).resolves.toBeUndefined()
    // Exactly 4 endpoint probes (3 failed + 1 real JSON failure) + 2 index calls.
    expect(fetch).toHaveBeenCalledTimes(6)
  })

  it('rejects need_token endpoints locally when using session auth', async () => {
    const calls: string[] = []
    stubFetch(async (input) => {
      calls.push(input)
      if (input.includes('action=endpoint')) {
        return {
          status: 200,
          text: JSON.stringify({
            status: 'success',
            response: [
              { endpoint: 'endpoint', alias: [], cost: 500, need_token: false },
              { endpoint: 'index', alias: [], cost: 1000, need_token: false },
              { endpoint: 'add_tag', alias: ['addtag'], cost: 2000, need_token: true }
            ],
            info: { balance: 59_500, ttl: 60, total: 1, overshoot: 0 }
          })
        }
      }
      return okIndex()
    })

    const c = client({ apiKey: '', sessionCookie: 'sess' })
    await expect(c.apiCall('addtag')).rejects.toThrow('requires an API key')
    expect(calls.some((url) => url.includes('addtag'))).toBe(false)
    expect(fetch).toHaveBeenCalledTimes(2) // action=endpoint + action=index only
  })

  it('uses info.ttl on 429 without retrying', async () => {
    stubFetch(async () => ({
      status: 429,
      text: JSON.stringify({
        status: 'failure',
        error: 'Rate limit exceeded',
        response: [],
        info: { balance: -100, ttl: 25, total: 5, overshoot: 1 }
      })
    }))
    const c = client({ apiKey: 'key' })
    await expect(c.previewBbcode('x')).rejects.toThrow('Try again in 26 s')
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('deducts catalog cost locally when preview returns HTML without info', async () => {
    vi.useFakeTimers()
    try {
      stubFetch(async (input) => {
        if (input.includes('action=endpoint')) {
          return {
            status: 200,
            text: JSON.stringify({
              status: 'success',
              response: [
                { endpoint: 'endpoint', alias: [], cost: 500, need_token: false },
                { endpoint: 'preview', alias: [], cost: 1000, need_token: false }
              ],
              info: { balance: 1000, ttl: 15, total: 1, overshoot: 0 }
            })
          }
        }
        return { status: 200, text: '<strong>preview</strong>' }
      })

      const c = client({ apiKey: 'key' })
      await expect(c.previewBbcode('first')).resolves.toBe('<strong>preview</strong>')
      const second = c.previewBbcode('second')
      await vi.advanceTimersByTimeAsync(15_500)
      expect(fetch).toHaveBeenCalledTimes(2)
      await vi.advanceTimersByTimeAsync(600)
      await second
      expect(fetch).toHaveBeenCalledTimes(3)
    } finally {
      vi.useRealTimers()
    }
  })

  it('falls back to window pacing for unlisted actions', async () => {
    stubFetch(async (input) => {
      if (input.includes('action=endpoint')) {
        return {
          status: 200,
          text: JSON.stringify({
            status: 'success',
            response: [{ endpoint: 'endpoint', alias: [], cost: 500, need_token: false }],
            info: { balance: 59_500, ttl: 60, total: 1, overshoot: 0 }
          })
        }
      }
      return { status: 200, text: '<strong>ok</strong>' }
    })

    const c = client({ apiKey: 'key' })
    await expect(c.previewBbcode('[b]ok[/b]')).resolves.toBe('<strong>ok</strong>')
    expect(fetch).toHaveBeenCalledTimes(2)
  })
})
