import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { Handlers } from '@main/handlers'
import { EventHub } from '../events'
import { MAX_BODY_BYTES, createRequestListener } from '../http'

const startNew = vi.fn(async (_path: string) => {})
const handlers = {
  'upload:startNew': startNew,
  'workspace:clear': async () => {
    throw new Error('disk on fire')
  }
} as unknown as Handlers

let server: Server
let base: string

beforeAll(async () => {
  server = createServer(
    createRequestListener({
      backend: { handlers, resolveWorkspaceFile: async () => '', torrentPath: () => null },
      events: new EventHub(),
      allowedHosts: ['127.0.0.1'],
      logPath: async () => ''
    })
  )
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

afterAll(() => {
  server.close()
})

function invoke(channel: string, body: string, headers: Record<string, string> = {}) {
  return fetch(`${base}/api/invoke/${channel}`, {
    method: 'POST',
    headers: { Origin: base, 'Content-Type': 'application/json', ...headers },
    body
  })
}

describe('POST /api/invoke/:channel', () => {
  it('runs the handler with the checked arguments', async () => {
    const response = await invoke('upload:startNew', JSON.stringify(['/music/Album']))
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ result: null })
    expect(startNew).toHaveBeenCalledWith('/music/Album')
  })

  it('answers 404 for an unknown channel', async () => {
    expect((await invoke('nope:nothing', '[]')).status).toBe(404)
    expect((await invoke('toString', '[]')).status).toBe(404)
  })

  it('answers 400 for bad arguments or bad JSON', async () => {
    expect((await invoke('upload:startNew', '[42]')).status).toBe(400)
    expect((await invoke('upload:startNew', '{')).status).toBe(400)
    expect((await invoke('upload:startNew', '{"path":"x"}')).status).toBe(400)
  })

  it('answers 413 for a body over the limit', async () => {
    const response = await invoke('upload:startNew', JSON.stringify(['x'.repeat(MAX_BODY_BYTES)]))
    expect(response.status).toBe(413)
  })

  it('answers 500 with the message when the handler fails', async () => {
    const response = await invoke('workspace:clear', '[]')
    expect(response.status).toBe(500)
    expect(await response.json()).toEqual({ error: 'disk on fire' })
  })

  it('refuses a post from another origin', async () => {
    expect((await invoke('upload:startNew', '["/a"]', { Origin: 'https://evil.example' })).status).toBe(403)
  })
})
