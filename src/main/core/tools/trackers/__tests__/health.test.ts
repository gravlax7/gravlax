import { afterEach, describe, expect, it, vi } from 'vitest'
import { defaultConfig } from '@main/core/config/defaults'
import { resetTrackerClients } from '../gazelle'
import { healthcheckTrackers, testTrackerConnection, trackerHealthRowsReady } from '../health'
import { trackerHealthStore } from '@main/services/trackerHealthStore'

afterEach(() => {
  resetTrackerClients()
  trackerHealthStore.reset()
  vi.unstubAllGlobals()
})

function okIndex(): string {
  return JSON.stringify({
    status: 'success',
    response: { authkey: 'ak', passkey: 'pk' }
  })
}

function stubFetch(handler: (headers: Headers) => { status: number; text: string }): ReturnType<typeof vi.fn> {
  const fetch = vi.fn(async (_input: string, init?: RequestInit) => {
    const result = handler(new Headers(init?.headers))
    return {
      status: result.status,
      ok: result.status >= 200 && result.status < 300,
      url: 'https://redacted.example/ajax.php?action=index',
      text: async () => result.text,
      headers: { get: () => null, getSetCookie: () => [] }
    }
  })
  vi.stubGlobal('fetch', fetch)
  return fetch
}

function config() {
  const cfg = defaultConfig()
  cfg.trackers.redacted = {
    ...cfg.trackers.redacted,
    enabled: true,
    siteUrl: 'redacted.example',
    announceUrl: 'announce.redacted.example',
    apiKey: 'api-key',
    sessionCookie: 'session-cookie'
  }
  return cfg
}

describe('healthcheckTrackers', () => {
  it('checks only the rows it is asked for', async () => {
    const cfg = config()
    const fetch = stubFetch(() => ({ status: 200, text: okIndex() }))
    const rows = await healthcheckTrackers(cfg, undefined, 'settings-save', undefined,
      (rowId) => rowId === 'trackers:redacted:api')
    expect(rows.map((row) => row.id)).toEqual(['trackers:redacted:api'])
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('skips the session check once the API check hits a rate limit', async () => {
    const cfg = config()
    const fetch = stubFetch(() => ({ status: 429, text: '' }))
    const rows = await healthcheckTrackers(cfg, ['redacted'], 'upload')
    expect(rows.map((row) => row.status)).toEqual(['failing', 'failing'])
    expect(rows[1]?.detail).toMatch(/Rate limited by the tracker/)
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('checks API and session independently without auth fallback', async () => {
    const calls = stubFetch((headers) => {
      if (headers.get('Authorization') === 'api-key') return { status: 200, text: okIndex() }
      return { status: 200, text: JSON.stringify({ status: 'failure', error: 'expired session' }) }
    })

    const rows = await healthcheckTrackers(config())

    expect(rows).toMatchObject([
      { id: 'trackers:redacted:api', name: 'Redacted API', status: 'available' },
      {
        id: 'trackers:redacted:session',
        name: 'Redacted Session',
        status: 'failing',
        detail: 'expired session'
      },
      { id: 'trackers:orpheus:api', status: 'disabled' },
      { id: 'trackers:orpheus:session', status: 'disabled' }
    ])
    expect(calls).toHaveBeenCalledTimes(2)

    const headers = calls.mock.calls.map(([, init]) => new Headers((init as RequestInit | undefined)?.headers))
    expect(headers[0]?.get('Authorization')).toBe('api-key')
    expect(headers[1]?.get('Cookie')).toBe('session=session-cookie')
    expect(headers.some((value) => value.get('Authorization') === 'api-key' && value.get('Cookie') === null)).toBe(true)
    expect(headers.some((value) => value.get('Authorization') === null && value.get('Cookie') === 'session=session-cookie')).toBe(true)
  })

  it('fails a blank credential without a request and keeps disabled tracker rows', async () => {
    const cfg = config()
    cfg.trackers.redacted.apiKey = ''
    const calls = stubFetch(() => ({ status: 200, text: okIndex() }))

    const rows = await healthcheckTrackers(cfg)

    expect(rows).toMatchObject([
      { id: 'trackers:redacted:api', status: 'failing', detail: 'Missing API key' },
      { id: 'trackers:redacted:session', status: 'available' },
      { id: 'trackers:orpheus:api', status: 'disabled' },
      { id: 'trackers:orpheus:session', status: 'disabled' }
    ])
    expect(calls).toHaveBeenCalledTimes(1)
  })

  it('does not retry failed health check requests', async () => {
    const fetch = vi.fn(async () => {
      throw Object.assign(new TypeError('fetch failed'), { code: 'ECONNREFUSED' })
    })
    vi.stubGlobal('fetch', fetch)

    const rows = await healthcheckTrackers(config())

    expect(rows[0]).toMatchObject({ status: 'failing' })
    expect(rows[1]).toMatchObject({ status: 'failing' })
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('reports pending tracker rows before the request finishes', async () => {
    let continueFetch!: () => void
    const gate = new Promise<void>((resolve) => {
      continueFetch = resolve
    })
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        await gate
        return {
          status: 200,
          ok: true,
          url: 'https://redacted.example/ajax.php?action=index',
          text: async () => okIndex(),
          headers: { get: () => null, getSetCookie: () => [] }
        }
      })
    )
    const seen: string[] = []
    const pending = healthcheckTrackers(config(), undefined, 'manual', (row) => {
      seen.push(`${row.id}:${row.status}`)
    })
    await Promise.resolve()
    expect(seen.slice(0, 4)).toEqual([
      'trackers:redacted:api:checking',
      'trackers:redacted:session:checking',
      'trackers:orpheus:api:disabled',
      'trackers:orpheus:session:disabled'
    ])
    continueFetch()
    const rows = await pending
    expect(rows[0]).toMatchObject({ id: 'trackers:redacted:api', status: 'available' })
    expect(seen).toContain('trackers:redacted:api:available')
  })

  it('aborts a tracker probe after its health timeout', async () => {
    const originalTimeout = AbortSignal.timeout.bind(AbortSignal)
    const timeoutSpy = vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => originalTimeout(Math.min(ms, 5)))
    try {
      vi.stubGlobal(
        'fetch',
        vi.fn((_input: string, init?: RequestInit) => {
          return new Promise((_resolve, reject) => {
            const signal = init?.signal
            if (!signal) return
            if (signal.aborted) {
              reject(signal.reason ?? new DOMException('The operation was aborted', 'AbortError'))
              return
            }
            signal.addEventListener(
              'abort',
              () => {
                reject(signal.reason ?? new DOMException('The operation was aborted', 'AbortError'))
              },
              { once: true }
            )
          })
        })
      )
      const rows = await healthcheckTrackers(config())
      expect(rows[0]).toMatchObject({ status: 'failing' })
      expect(rows[1]).toMatchObject({ status: 'failing' })
      expect(timeoutSpy).toHaveBeenCalled()
    } finally {
      timeoutSpy.mockRestore()
    }
  })

  it('requires every auth row for enabled trackers to pass', () => {
    expect(trackerHealthRowsReady([])).toBe(false)
    expect(
      trackerHealthRowsReady([
        { id: 'trackers:redacted:api', name: 'Redacted API', status: 'available' },
        { id: 'trackers:redacted:session', name: 'Redacted Session', status: 'available' },
        { id: 'trackers:orpheus:api', name: 'Orpheus API', status: 'disabled' },
        { id: 'trackers:orpheus:session', name: 'Orpheus Session', status: 'disabled' }
      ])
    ).toBe(true)
    expect(
      trackerHealthRowsReady([
        { id: 'trackers:redacted:api', name: 'Redacted API', status: 'available' },
        { id: 'trackers:redacted:session', name: 'Redacted Session', status: 'failing' }
      ])
    ).toBe(false)
  })
})

describe('testTrackerConnection', () => {
  it('validates host and credentials and checks configured auth modes', async () => {
    const tracker = config().trackers.redacted
    await expect(
      testTrackerConnection('redacted', { ...tracker, siteUrl: '' })
    ).resolves.toEqual({ ok: false, error: 'Site host is required' })

    await expect(
      testTrackerConnection('redacted', { ...tracker, apiKey: '', sessionCookie: '' })
    ).resolves.toEqual({ ok: false, error: 'API key or session cookie is required' })

    stubFetch(() => ({ status: 200, text: okIndex() }))
    await expect(
      testTrackerConnection('redacted', { ...tracker, enabled: false })
    ).resolves.toEqual({ ok: true, detail: 'API & session verified' })

    await expect(
      testTrackerConnection('redacted', { ...tracker, sessionCookie: '' })
    ).resolves.toEqual({ ok: true, detail: 'API verified (no session cookie)' })
  })
})
