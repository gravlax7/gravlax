import type { IncomingMessage } from 'node:http'
import { BlockList, isIP } from 'node:net'
import type { TLSSocket } from 'node:tls'
import { logDiagnostic } from '@main/core/diagnosticLog'

/** Who sent a request, as far as the server can trust it. */
export interface Client {
  ip: string
  https: boolean
  /** The host the browser used, port included. */
  host: string
}

/**
 * Reads `X-Forwarded-*` only from the proxies in `trusted` (IPs or CIDRs).
 * From anyone else they could be forged, so the socket and `Host` count instead.
 */
export class Proxies {
  private readonly list = new BlockList()
  private readonly empty: boolean
  private warned = false

  constructor(trusted: string[]) {
    this.empty = trusted.length === 0
    for (const entry of trusted) {
      const [address = '', prefix] = entry.split('/')
      const type = isIP(address) === 6 ? 'ipv6' : isIP(address) === 4 ? 'ipv4' : null
      if (!type) throw new Error(`bad --trusted-proxy: ${entry}`)
      if (prefix === undefined) this.list.addAddress(address, type)
      else this.list.addSubnet(address, Number(prefix), type)
    }
  }

  client(req: IncomingMessage): Client {
    const peer = plainIp(req.socket.remoteAddress ?? '')
    const own: Client = {
      ip: peer,
      https: Boolean((req.socket as TLSSocket).encrypted),
      host: req.headers.host ?? ''
    }
    const forwardedFor = header(req, 'x-forwarded-for')
    if (!this.trusts(peer)) {
      if (forwardedFor && !this.warned) {
        this.warned = true
        console.warn(`X-Forwarded-For came from ${peer}, which is not trusted. Behind a proxy, set --trusted-proxy.`)
        logDiagnostic('auth_untrusted_proxy', { ip: peer })
      }
      return own
    }
    // The rightmost entry that isn't one of our proxies is the client.
    const hops = (forwardedFor ?? '').split(',').map((hop) => plainIp(hop.trim())).filter(Boolean)
    const ip = hops.reverse().find((hop) => !this.trusts(hop)) ?? hops.at(-1) ?? peer
    const proto = last(header(req, 'x-forwarded-proto'))
    return {
      ip,
      https: proto ? proto.toLowerCase() === 'https' : own.https,
      host: last(header(req, 'x-forwarded-host')) || own.host
    }
  }

  private trusts(ip: string): boolean {
    if (this.empty) return false
    const type = isIP(ip) === 6 ? 'ipv6' : isIP(ip) === 4 ? 'ipv4' : null
    return type !== null && this.list.check(ip, type)
  }
}

/** `::ffff:1.2.3.4` is an IPv4 client on a dual-stack socket. */
function plainIp(ip: string): string {
  return ip.startsWith('::ffff:') && isIP(ip.slice(7)) === 4 ? ip.slice(7) : ip
}

function header(req: IncomingMessage, name: string): string | undefined {
  const value = req.headers[name]
  return Array.isArray(value) ? value.join(',') : value
}

/** The entry the nearest proxy added. */
function last(value: string | undefined): string {
  return value?.split(',').at(-1)?.trim() ?? ''
}
