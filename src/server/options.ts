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
  toolPaths: Partial<ToolsConfig>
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
      'dev-no-auth': { type: 'boolean' },
      ...Object.fromEntries(TOOL_IDS.map((id) => [id, { type: 'string' as const }]))
    },
    strict: true
  })
  const port = Number(values.port ?? env.GRAVLAX_PORT ?? 7480)
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error(`bad port: ${values.port ?? env.GRAVLAX_PORT}`)
  const toolPaths: Partial<ToolsConfig> = {}
  for (const id of TOOL_IDS) {
    const value = (values as Record<string, unknown>)[id] as string | undefined ?? env[`GRAVLAX_${id.toUpperCase()}`]
    if (value) toolPaths[id] = value
  }
  return {
    host: values.host ?? env.GRAVLAX_HOST ?? '127.0.0.1',
    port,
    dataDir: resolve(values['data-dir'] ?? env.GRAVLAX_DATA_DIR ?? join(homedir(), '.local/share/gravlax')),
    allowedHosts: (values['allowed-host'] ?? env.GRAVLAX_ALLOWED_HOSTS?.split(',') ?? [])
      .map((host) => host.trim().toLowerCase())
      .filter(Boolean),
    toolPaths,
    devNoAuth: values['dev-no-auth'] ?? false
  }
}

export function isLoopback(host: string): boolean {
  return host === 'localhost' || host === '::1' || /^127\./.test(host)
}
