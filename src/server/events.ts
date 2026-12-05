import type { ServerResponse } from 'node:http'

const HEARTBEAT_MS = 25_000

/** The open SSE streams. Every event goes to every tab. */
export class EventHub {
  private readonly clients = new Set<ServerResponse>()
  private heartbeat: NodeJS.Timeout | null = null

  get size(): number {
    return this.clients.size
  }

  add(res: ServerResponse): void {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-store',
      Connection: 'keep-alive',
      // nginx buffers responses by default, which holds events back.
      'X-Accel-Buffering': 'no'
    })
    res.write(': connected\n\n')
    this.clients.add(res)
    res.on('close', () => this.remove(res))
    // Proxies drop idle connections, so send a comment line now and then.
    this.heartbeat ??= setInterval(() => this.write(': ping\n\n'), HEARTBEAT_MS).unref()
  }

  send = (channel: string, payload: unknown): void => {
    this.write(`event: ${channel}\ndata: ${JSON.stringify(payload)}\n\n`)
  }

  close(): void {
    for (const res of this.clients) res.end()
    this.clients.clear()
    this.stopHeartbeat()
  }

  private write(chunk: string): void {
    for (const res of this.clients) {
      if (res.destroyed || res.writableEnded) this.remove(res)
      else res.write(chunk)
    }
  }

  private remove(res: ServerResponse): void {
    this.clients.delete(res)
    if (this.clients.size === 0) this.stopHeartbeat()
  }

  private stopHeartbeat(): void {
    if (this.heartbeat) clearInterval(this.heartbeat)
    this.heartbeat = null
  }
}
