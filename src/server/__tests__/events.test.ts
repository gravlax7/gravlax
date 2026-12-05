import { EventEmitter } from 'node:events'
import type { ServerResponse } from 'node:http'
import { describe, expect, it, vi } from 'vitest'
import { EventHub } from '../events'

function fakeResponse() {
  const res = Object.assign(new EventEmitter(), {
    chunks: [] as string[],
    destroyed: false,
    writableEnded: false,
    writeHead: () => res,
    write: (chunk: string) => {
      res.chunks.push(chunk)
      return true
    },
    end: () => {
      res.writableEnded = true
    }
  })
  return res
}

describe('EventHub', () => {
  it('sends every event to every client', () => {
    const hub = new EventHub()
    const a = fakeResponse()
    const b = fakeResponse()
    hub.add(a as unknown as ServerResponse)
    hub.add(b as unknown as ServerResponse)
    hub.send('upload:notify', { level: 'info', message: 'hi' })
    const event = 'event: upload:notify\ndata: {"level":"info","message":"hi"}\n\n'
    expect(a.chunks).toContain(event)
    expect(b.chunks).toContain(event)
    hub.close()
  })

  it('drops a closed client', () => {
    const hub = new EventHub()
    const a = fakeResponse()
    const b = fakeResponse()
    hub.add(a as unknown as ServerResponse)
    hub.add(b as unknown as ServerResponse)
    a.emit('close')
    hub.send('stats:changed', {})
    expect(hub.size).toBe(1)
    expect(a.chunks.some((chunk) => chunk.startsWith('event:'))).toBe(false)
    hub.close()
  })

  it('ends the streams of a session that logs out or expires', () => {
    vi.useFakeTimers()
    try {
      const hub = new EventHub()
      const mine = fakeResponse()
      const other = fakeResponse()
      const short = fakeResponse()
      hub.add(mine as unknown as ServerResponse, { key: 'a', createdAt: 0, expiresAt: Date.now() + 60_000 })
      hub.add(other as unknown as ServerResponse, { key: 'b', createdAt: 0, expiresAt: Date.now() + 60_000 })
      hub.add(short as unknown as ServerResponse, { key: 'c', createdAt: 0, expiresAt: Date.now() + 1_000 })
      hub.closeSession('a')
      expect(mine.writableEnded).toBe(true)
      expect(other.writableEnded).toBe(false)
      vi.advanceTimersByTime(1_000)
      expect(short.writableEnded).toBe(true)
      expect(other.writableEnded).toBe(false)
      hub.close()
    } finally {
      vi.useRealTimers()
    }
  })
})
