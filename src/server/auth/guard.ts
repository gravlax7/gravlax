import type { IncomingMessage } from 'node:http'
import { AuthError, sameSecret, type Auth, type Login } from './routes'
import type { Client, Proxies } from './proxy'
import { csrfToken } from './sessions'

/** Routes a stranger may reach. Everything outside /api/ is the app's static files. */
const PUBLIC_ROUTES = new Set(['/api/auth/me', '/api/auth/login', '/api/auth/bootstrap'])

/**
 * Runs before every route: the host allowlist (stops DNS rebinding), the Origin
 * check (stops cross-site posts), the rate limit, then the session and its CSRF
 * token. `auth` is null under --dev-no-auth.
 */
export async function guard(
  req: IncomingMessage,
  path: string,
  options: { auth: Auth | null; allowedHosts: string[]; proxies: Proxies }
): Promise<{ login: Login | null; client: Client }> {
  const client = options.proxies.client(req)
  if (options.allowedHosts.length > 0 && !options.allowedHosts.includes(hostName(client.host))) {
    throw new AuthError(421, 'this host name is not allowed')
  }
  const reads = req.method === 'GET' || req.method === 'HEAD'
  const sent = origin(req.headers.origin ?? req.headers.referer)
  if (!reads && (!sent || sent !== origin(`${client.https ? 'https' : 'http'}://${client.host}`))) {
    throw new AuthError(403, 'cross-origin request refused')
  }
  if (!options.auth) return { login: null, client }
  options.auth.limits.check(path, client.ip)

  const login = await options.auth.current(req, client.https)
  if (!login) {
    if (path.startsWith('/api/') && !PUBLIC_ROUTES.has(path)) throw new AuthError(401, 'log in first')
    return { login: null, client }
  }
  const token = req.headers['x-csrf-token']
  if (!reads && (typeof token !== 'string' || !sameSecret(token, csrfToken(login.id)))) {
    throw new AuthError(403, 'bad CSRF token')
  }
  return { login, client }
}

/** Scheme, host and port, with default ports dropped. Null when missing or bad. */
function origin(url: string | undefined): string | null {
  try {
    return url ? new URL(url).origin : null
  } catch {
    return null
  }
}

function hostName(host: string): string {
  const name = host.startsWith('[') ? host.slice(0, host.indexOf(']') + 1) : host.split(':')[0]!
  return name.toLowerCase()
}
