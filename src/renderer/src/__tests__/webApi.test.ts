import { describe, expect, it, vi } from 'vitest'
import { createWebTransport } from '../webApi'

type Listener = (event: { data?: unknown }) => void

function fakeEventSource() {
  const listeners = new Map<string, Set<Listener>>()
  return {
    addEventListener: (type: string, listener: Listener) => {
      if (!listeners.has(type)) listeners.set(type, new Set())
      listeners.get(type)!.add(listener)
    },
    removeEventListener: (type: string, listener: Listener) => listeners.get(type)?.delete(listener),
    emit: (type: string, data?: unknown) => {
      for (const listener of listeners.get(type) ?? []) listener({ data })
    }
  }
}

describe('createWebTransport', () => {
  it('delivers events by channel until unsubscribed', () => {
    const source = fakeEventSource()
    const transport = createWebTransport({ createEventSource: () => source, fetch: vi.fn(), platform: 'linux' })
    const seen: unknown[] = []
    const off = transport.on('upload:notify', (payload) => seen.push(payload))
    transport.on('stats:changed', () => seen.push('stats'))
    source.emit('upload:notify', JSON.stringify({ level: 'info', message: 'a' }))
    off()
    source.emit('upload:notify', JSON.stringify({ level: 'info', message: 'b' }))
    expect(seen).toEqual([{ level: 'info', message: 'a' }])
  })

  it('asks for the upload state again after a reconnect', async () => {
    const source = fakeEventSource()
    const fetch = vi.fn(async () => new Response(JSON.stringify({ result: { id: 'state' } })))
    const transport = createWebTransport({ createEventSource: () => source, fetch, platform: 'linux' })
    const states: unknown[] = []
    transport.on('upload:state', (state) => states.push(state))
    source.emit('open')
    expect(fetch).not.toHaveBeenCalled()
    source.emit('open')
    await vi.waitFor(() => expect(states).toEqual([{ id: 'state' }]))
    expect(fetch).toHaveBeenCalledWith('/api/invoke/upload%3AgetState', expect.objectContaining({ method: 'POST' }))
  })

  it('drops trailing omitted arguments instead of sending null', async () => {
    const fetch = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => new Response(JSON.stringify({ result: null })))
    const transport = createWebTransport({ createEventSource: fakeEventSource, fetch, platform: 'linux' })
    await transport.invoke('upload:setFilenameOverride', ['track-1', undefined])
    expect(fetch.mock.calls[0]![1]!.body).toBe('["track-1"]')
  })

  it('throws the server message when a call fails', async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify({ error: 'nope' }), { status: 500 }))
    const transport = createWebTransport({ createEventSource: fakeEventSource, fetch, platform: 'linux' })
    await expect(transport.invoke('upload:cancel', [])).rejects.toThrow('nope')
  })
})
