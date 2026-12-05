import type { Platform, Transport } from '@shared/api'
import type { MeReply } from '@shared/auth'
import type { IpcEventChannel } from '@shared/ipc'

interface EventSourceLike {
  addEventListener(type: string, listener: (event: { data?: unknown }) => void): void
  removeEventListener(type: string, listener: (event: { data?: unknown }) => void): void
}

export interface WebTransportOptions {
  fetch?: typeof globalThis.fetch
  createEventSource?: (url: string) => EventSourceLike
  platform?: Platform
  /** Sent as X-Csrf-Token on every call. */
  csrfToken?: string
  /** Runs when the session is gone: a 401, or an event stream that ends while logged out. */
  onLoggedOut?: () => void
}

/** Talks to the Gravlax server: `POST /api/invoke/:channel` for calls, one SSE stream for events. */
export function createWebTransport(options: WebTransportOptions = {}): Transport {
  const doFetch = options.fetch ?? globalThis.fetch.bind(globalThis)
  const createEventSource = options.createEventSource ?? ((url: string) => new EventSource(url))
  const listeners = new Map<IpcEventChannel, Set<(payload: never) => void>>()
  let source: EventSourceLike | null = null

  const invoke: Transport['invoke'] = async (channel, args) => {
    // JSON turns an omitted argument into null, which the argument checks refuse.
    const sent: unknown[] = [...args]
    while (sent.length > 0 && sent.at(-1) === undefined) sent.pop()
    const response = await doFetch(`/api/invoke/${encodeURIComponent(channel)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(options.csrfToken && { 'X-Csrf-Token': options.csrfToken }) },
      body: JSON.stringify(sent)
    })
    if (response.status === 401) options.onLoggedOut?.()
    const body = (await response.json().catch(() => ({}))) as { result?: unknown; error?: string }
    if (!response.ok) throw new Error(body.error ?? `${channel} failed (${response.status})`)
    return body.result as never
  }

  const dispatch = (channel: IpcEventChannel, payload: unknown): void => {
    for (const callback of listeners.get(channel) ?? []) (callback as (payload: unknown) => void)(payload)
  }

  const subscribe = (channel: IpcEventChannel): void => {
    source ??= openSource()
    source.addEventListener(channel, (event) => {
      if (typeof event.data === 'string') dispatch(channel, JSON.parse(event.data))
    })
  }

  const openSource = (): EventSourceLike => {
    const next = createEventSource('/api/events')
    let opened = false
    // EventSource reconnects on its own. Events sent while it was away are
    // lost, so ask for the upload state again once it is back.
    next.addEventListener('open', () => {
      if (!opened) {
        opened = true
        return
      }
      void invoke('upload:getState', []).then((state) => dispatch('upload:state', state), () => {})
    })
    // The server ends the stream when the session expires or logs out.
    next.addEventListener('error', () => {
      void doFetch('/api/auth/me')
        .then((response) => response.json() as Promise<MeReply>)
        .then((me) => me.state !== 'ok' && options.onLoggedOut?.(), () => {})
    })
    return next
  }

  return {
    invoke,
    on: (channel, callback) => {
      let set = listeners.get(channel)
      if (!set) {
        set = new Set()
        listeners.set(channel, set)
        subscribe(channel)
      }
      set.add(callback as (payload: never) => void)
      return () => {
        set.delete(callback as (payload: never) => void)
      }
    },
    host: 'web',
    platform: options.platform ?? browserPlatform()
  }
}

function browserPlatform(): Platform {
  const name = globalThis.navigator?.platform ?? ''
  if (/mac|iphone|ipad/i.test(name)) return 'darwin'
  if (/win/i.test(name)) return 'win32'
  return 'linux'
}
