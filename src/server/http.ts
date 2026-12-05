import type { IncomingMessage, RequestListener, ServerResponse } from 'node:http'
import { realpath, stat } from 'node:fs/promises'
import { basename, extname, join, relative, resolve, isAbsolute } from 'node:path'
import { ZodError } from 'zod'
import type { IpcInvokeChannel } from '@shared/ipc'
import { FileAccessError, readServedFile, type Backend } from '@main/backend'
import { invokeHandler } from '@main/handlers'
import type { EventHub } from './events'

export const MAX_BODY_BYTES = 5 * 1024 * 1024

export interface HttpDeps {
  backend: Pick<Backend, 'handlers' | 'resolveWorkspaceFile' | 'torrentPath'>
  events: EventHub
  /** The built renderer. Missing in dev, where Vite serves it. */
  staticDir?: string
  /** Host names the server answers to. Empty allows any. */
  allowedHosts: string[]
  logPath: () => Promise<string>
}

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message)
  }
}

export function createRequestListener(deps: HttpDeps): RequestListener {
  return (req, res) => {
    void route(deps, req, res).catch((err: unknown) => {
      const status = err instanceof HttpError || err instanceof FileAccessError ? err.status : 500
      if (res.headersSent) {
        res.destroy()
        return
      }
      sendJson(res, status, { error: err instanceof Error ? err.message : String(err) })
    })
  }
}

async function route(deps: HttpDeps, req: IncomingMessage, res: ServerResponse): Promise<void> {
  checkRequest(deps, req)
  const url = new URL(req.url ?? '/', 'http://localhost')
  const path = url.pathname

  const invoke = /^\/api\/invoke\/([^/]+)$/.exec(path)
  if (invoke) {
    if (req.method !== 'POST') throw new HttpError(405, 'use POST')
    const channel = decodeURIComponent(invoke[1]!)
    if (!Object.hasOwn(deps.backend.handlers, channel)) throw new HttpError(404, `unknown channel ${channel}`)
    const args = await readJsonBody(req)
    if (!Array.isArray(args)) throw new HttpError(400, 'the body must be a JSON array')
    let result: unknown
    try {
      result = await invokeHandler(deps.backend.handlers, channel as IpcInvokeChannel, args)
    } catch (err) {
      if (err instanceof ZodError) throw new HttpError(400, `bad arguments for ${channel}: ${err.message}`)
      throw err
    }
    sendJson(res, 200, { result: result ?? null })
    return
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'method not allowed')

  if (path === '/api/events') {
    deps.events.add(res)
    return
  }

  if (path === '/api/file') {
    const file = await servedFile(deps, url.searchParams.get('path') ?? '')
    const { data, type } = await readServedFile(file)
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache', 'Content-Length': data.length })
    res.end(data)
    return
  }

  const torrent = /^\/api\/torrent\/([^/]+)$/.exec(path)
  if (torrent) {
    const file = deps.backend.torrentPath(decodeURIComponent(torrent[1]!))
    if (!file) throw new HttpError(404, 'that torrent file is not available')
    const { data, type } = await readServedFile(file)
    res.writeHead(200, {
      'Content-Type': type,
      'Content-Length': data.length,
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(basename(file))}`
    })
    res.end(data)
    return
  }

  if (path.startsWith('/api/')) throw new HttpError(404, 'not found')
  await serveStatic(deps.staticDir, path, res)
}

/** Stops DNS rebinding (host allowlist) and cross-site posts (Origin must match Host). */
function checkRequest(deps: HttpDeps, req: IncomingMessage): void {
  const host = req.headers.host ?? ''
  if (deps.allowedHosts.length > 0 && !deps.allowedHosts.includes(hostName(host))) {
    throw new HttpError(421, 'this host name is not allowed')
  }
  if (req.method === 'GET' || req.method === 'HEAD') return
  const origin = req.headers.origin ?? req.headers.referer
  let originHost: string | null = null
  try {
    originHost = origin ? new URL(origin).host : null
  } catch {
    originHost = null
  }
  if (!originHost || originHost !== host) throw new HttpError(403, 'cross-origin request refused')
}

function hostName(host: string): string {
  if (host.startsWith('[')) return host.slice(0, host.indexOf(']') + 1)
  return host.split(':')[0]!.toLowerCase()
}

async function servedFile(deps: HttpDeps, path: string): Promise<string> {
  // The diagnostic log is the one file outside the workspace the UI may read.
  const [resolved, log] = await Promise.all([realpath(path), deps.logPath().then(realpath)]).catch(() => [])
  if (resolved && resolved === log) return resolved
  return deps.backend.resolveWorkspaceFile(path)
}

function readJsonBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolveBody, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (chunk: Buffer) => {
      size += chunk.length
      // Keep reading and drop the rest, so the client still gets the 413.
      if (size > MAX_BODY_BYTES) reject(new HttpError(413, 'request body too large'))
      else chunks.push(chunk)
    })
    req.on('error', reject)
    req.on('end', () => {
      try {
        resolveBody(JSON.parse(Buffer.concat(chunks).toString('utf8') || '[]'))
      } catch {
        reject(new HttpError(400, 'the body is not valid JSON'))
      }
    })
  })
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const data = JSON.stringify(body)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(data),
    'Cache-Control': 'no-store'
  })
  res.end(data)
}

const STATIC_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.json': 'application/json'
}

async function serveStatic(root: string | undefined, path: string, res: ServerResponse): Promise<void> {
  if (!root) throw new HttpError(404, 'not found')
  let file = resolve(root, `.${decodeURIComponent(path)}`)
  const rel = relative(root, file)
  if (rel.startsWith('..') || isAbsolute(rel)) throw new HttpError(404, 'not found')
  const found = await stat(file).then((info) => info.isFile(), () => false)
  // Unknown paths get the app, so a reload on any URL still loads it.
  if (!found) file = join(root, 'index.html')
  const { data } = await readServedFile(file)
  res.writeHead(200, {
    'Content-Type': STATIC_TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream',
    'Content-Length': data.length
  })
  res.end(data)
}
