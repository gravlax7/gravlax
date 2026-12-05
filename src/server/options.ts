import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { TOOL_IDS } from '@main/core/tools/binaries'
import type { ToolsConfig } from '@shared/types/config'

export interface ServerOptions {
  host: string
  port: number
  dataDir: string
  allowedHosts: string[]
  /** IPs or CIDRs whose X-Forwarded-* headers count. */
  trustedProxies: string[]
  sessionTtlHours: number
  /** From flags and env only; '' finds the tool on PATH. */
  toolPaths: ToolsConfig
  devNoAuth: boolean
}

/** Flags win over environment variables, which win over defaults. */
export function readOptions(argv: string[], env: NodeJS.ProcessEnv): ServerOptions {
  const { values } = parseArgs({
    args: argv,
    options: {
      host: { type: 'string' },
      port: { type: 'string' },
      'data-dir': { type: 'string' },
      'allowed-host': { type: 'string', multiple: true },
      'trusted-proxy': { type: 'string', multiple: true },
      'session-ttl': { type: 'string' },
      'dev-no-auth': { type: 'boolean' },
      ...Object.fromEntries(TOOL_IDS.map((id) => [id, { type: 'string' as const }]))
    },
    strict: true
  })
  const port = Number(values.port ?? env.GRAVLAX_PORT ?? 7480)
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error(`bad port: ${values.port ?? env.GRAVLAX_PORT}`)
  const sessionTtlHours = Number(values['session-ttl'] ?? env.GRAVLAX_SESSION_TTL ?? 24)
  if (!(sessionTtlHours > 0)) throw new Error(`bad session TTL: ${values['session-ttl'] ?? env.GRAVLAX_SESSION_TTL}`)
  const toolPaths = Object.fromEntries(
    TOOL_IDS.map((id) => [
      id,
      (((values as Record<string, unknown>)[id] as string | undefined) ?? env[`GRAVLAX_${id.toUpperCase()}`] ?? '').trim()
    ])
  ) as unknown as ToolsConfig
  return {
    host: values.host ?? env.GRAVLAX_HOST ?? '127.0.0.1',
    port,
    dataDir: dataDirOption(values['data-dir'], env),
    allowedHosts: (values['allowed-host'] ?? env.GRAVLAX_ALLOWED_HOSTS?.split(',') ?? [])
      .map((host) => host.trim().toLowerCase())
      .filter(Boolean),
    trustedProxies: (values['trusted-proxy'] ?? env.GRAVLAX_TRUSTED_PROXIES?.split(',') ?? [])
      .map((entry) => entry.trim())
      .filter(Boolean),
    sessionTtlHours,
    toolPaths,
    devNoAuth: values['dev-no-auth'] ?? false
  }
}

export function isLoopback(host: string): boolean {
  return host === 'localhost' || host === '::1' || /^127\./.test(host)
}

export function dataDirOption(flag: string | undefined, env: NodeJS.ProcessEnv): string {
  return resolve(flag ?? env.GRAVLAX_DATA_DIR ?? join(homedir(), '.local/share/gravlax'))
}
