import type { IncomingMessage, RequestListener, ServerResponse } from 'node:http'
import { stat } from 'node:fs/promises'
import { basename, extname, join, relative, resolve, isAbsolute } from 'node:path'
import { ZodError } from 'zod'
import type { MeReply } from '@shared/auth'
import type { IpcInvokeChannel } from '@shared/ipc'
import { FileAccessError, readServedFile, type Backend } from '@main/backend'
import { invokeHandler } from '@main/handlers'
import type { EventHub } from './events'
import { guard } from './auth/guard'
import type { Client, Proxies } from './auth/proxy'
import { AuthError, sessionCookie, type Auth, type Login } from './auth/routes'

export const MAX_BODY_BYTES = 5 * 1024 * 1024

export interface HttpDeps {
  backend: Pick<Backend, 'handlers' | 'resolveWorkspaceFile' | 'torrentPath'>
  events: EventHub
  /** The built renderer. Missing in dev, where Vite serves it. */
  staticDir?: string
  /** Host names the server answers to. Empty allows any. */
  allowedHosts: string[]
  /** Null under --dev-no-auth. */
  auth: Auth | null
  proxies: Proxies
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
      const status =
        err instanceof HttpError || err instanceof AuthError || err instanceof FileAccessError ? err.status : 500
      if (res.headersSent) {
        res.destroy()
        return
      }
      if (err instanceof AuthError && err.retryAfter) res.setHeader('Retry-After', String(err.retryAfter))
      sendJson(res, status, { error: err instanceof Error ? err.message : String(err) })
    })
  }
}

// The policy from index.html, with the spectral protocol swapped for 'self'.
const CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; " +
  "connect-src 'self'; frame-ancestors 'none'"

async function route(deps: HttpDeps, req: IncomingMessage, res: ServerResponse): Promise<void> {
  res.setHeader('Content-Security-Policy', CSP)
  res.setHeader('X-Frame-Options', 'DENY')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Referrer-Policy', 'same-origin')
  const url = new URL(req.url ?? '/', 'http://localhost')
  const path = url.pathname
  const { login, client } = await guard(req, path, deps)

  if (path.startsWith('/api/auth/')) {
    await authRoute(deps, path, login, client, req, res)
    return
  }

  const invoke = /^\/api\/invoke\/([^/]+)$/.exec(path)
  if (invoke) {
    if (req.method !== 'POST') throw new HttpError(405, 'use POST')
    const channel = decodePart(invoke[1]!)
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
    if (req.method !== 'GET') throw new HttpError(405, 'use GET')
    deps.events.add(res, login?.session)
    return
  }

  if (path === '/api/diagnostics/log') {
    const { data, type } = await readServedFile(await deps.logPath())
    res.writeHead(200, {
      'Content-Type': type,
      'Cache-Control': 'no-store',
      'Content-Length': data.length,
      'Content-Disposition': 'attachment; filename="tracker-diagnostics.log"'
    })
    res.end(data)
    return
  }

  if (path === '/api/file') {
    const file = await deps.backend.resolveWorkspaceFile(url.searchParams.get('path') ?? '')
    const { data, type } = await readServedFile(file)
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache', 'Content-Length': data.length })
    res.end(data)
    return
  }

  const torrent = /^\/api\/torrent\/([^/]+)$/.exec(path)
  if (torrent) {
    const file = deps.backend.torrentPath(decodePart(torrent[1]!))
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

async function authRoute(
  { auth, events }: HttpDeps,
  path: string,
  login: Login | null,
  client: Client,
  req: IncomingMessage,
  res: ServerResponse
): Promise<void> {
  if (path === '/api/auth/me') {
    if (req.method !== 'GET') throw new HttpError(405, 'use GET')
    sendJson(res, 200, auth ? auth.me(login) : ({ state: 'ok', devNoAuth: true } satisfies MeReply))
    return
  }
  if (!auth) throw new HttpError(404, 'not found')
  if (req.method !== 'POST') throw new HttpError(405, 'use POST')
  const start = async (pending: Promise<Login>): Promise<void> => {
    const next = await pending
    const maxAge = Math.floor((next.session.expiresAt - Date.now()) / 1000)
    res.setHeader('Set-Cookie', sessionCookie(next.id, maxAge, client.https))
    sendJson(res, 200, auth.me(next))
  }
  switch (path) {
    case '/api/auth/bootstrap':
      return start(readJsonBody(req).then((body) => auth.bootstrap(body, client.ip)))
    case '/api/auth/login':
      return start(readJsonBody(req).then((body) => auth.login(body, client.ip)))
    case '/api/auth/logout':
      if (login) {
        await auth.logout(login)
        events.closeSession(login.session.key)
      }
      res.setHeader('Set-Cookie', sessionCookie('', 0, client.https))
      sendJson(res, 200, auth.me(null))
      return
    case '/api/auth/password': {
      if (!login) throw new HttpError(401, 'log in first')
      const body = await readJsonBody(req)
      // Every session ends, so every open tab's stream does too.
      return start(
        auth.changePassword(body, login, client.ip).then((next) => {
          events.closeAll()
          return next
        })
      )
    }
    case '/api/auth/roots':
      await auth.setRoots(await readJsonBody(req), client.ip)
      sendJson(res, 200, auth.me(login))
      return
    default:
      throw new HttpError(404, 'not found')
  }
}

function decodePart(part: string): string {
  try {
    return decodeURIComponent(part)
  } catch {
    throw new HttpError(400, 'bad escape in the URL')
  }
}

function readJsonBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolveBody, reject) => {
    let chunks: Buffer[] = []
    let size = 0
    let tooLarge = false
    req.on('data', (chunk: Buffer) => {
      if (tooLarge) return
      size += chunk.length
      if (size <= MAX_BODY_BYTES) {
        chunks.push(chunk)
        return
      }
      // Keep reading and drop the rest, so the client still gets the 413.
      tooLarge = true
      chunks = []
      reject(new HttpError(413, 'request body too large'))
    })
    req.on('error', reject)
    req.on('end', () => {
      if (tooLarge) return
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
  const file = path === '/' ? join(root, 'index.html') : resolve(root, `.${decodePart(path)}`)
  const rel = relative(root, file)
  if (rel.startsWith('..') || isAbsolute(rel)) throw new HttpError(404, 'not found')
  const found = await stat(file).then((info) => info.isFile(), () => false)
  if (!found) {
    if (extname(file)) throw new HttpError(404, 'not found')
    // The app has no URL routes, and index.html loads its assets by relative
    // URL, so any other path goes back to the root.
    res.writeHead(302, { Location: '/' })
    res.end()
    return
  }
  const { data } = await readServedFile(file)
  res.writeHead(200, {
    'Content-Type': STATIC_TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream',
    'Content-Length': data.length
  })
  res.end(data)
}
