import type { ServerResponse } from 'node:http'
import type { Session } from './auth/sessions'

const HEARTBEAT_MS = 25_000

/** The open SSE streams. Every event goes to every tab. */
export class EventHub {
  /** Each stream, with the session key it belongs to (none under --dev-no-auth). */
  private readonly clients = new Map<ServerResponse, string | undefined>()
  private heartbeat: NodeJS.Timeout | null = null

  get size(): number {
    return this.clients.size
  }

  /** The stream ends when its session expires or logs out; the tab then lands on the login page. */
  add(res: ServerResponse, session?: Session): void {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-store',
      Connection: 'keep-alive',
      // nginx buffers responses by default, which holds events back.
      'X-Accel-Buffering': 'no'
    })
    res.write(': connected\n\n')
    this.clients.set(res, session?.key)
    // setTimeout fires at once past 2^31 - 1 ms (about 24 days).
    const wait = session && Math.min(session.expiresAt - Date.now(), 2 ** 31 - 1)
    const expiry = session ? setTimeout(() => res.end(), wait).unref() : undefined
    res.on('close', () => {
      clearTimeout(expiry)
      this.remove(res)
    })
    // Proxies drop idle connections, so send a comment line now and then.
    this.heartbeat ??= setInterval(() => this.write(': ping\n\n'), HEARTBEAT_MS).unref()
  }

  send = (channel: string, payload: unknown): void => {
    this.write(`event: ${channel}\ndata: ${JSON.stringify(payload)}\n\n`)
  }

  closeSession(key: string): void {
    for (const [res, owner] of this.clients) if (owner === key) res.end()
  }

  /** Ends every stream that belongs to a session. */
  closeAll(): void {
    for (const [res, owner] of this.clients) if (owner) res.end()
  }

  close(): void {
    for (const res of this.clients.keys()) res.end()
    this.clients.clear()
    this.stopHeartbeat()
  }

  private write(chunk: string): void {
    for (const res of this.clients.keys()) {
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
