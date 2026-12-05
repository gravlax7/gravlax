import { createServer } from 'node:http'
import { existsSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { version } from '../../package.json'
import { createBackend } from '@main/backend'
import { diagnosticLogPath } from '@main/core/diagnosticLog'
import { checkForUpdate } from '@main/services/updateCheck'
import { unrestrictedPathPolicy } from '@main/services/pathPolicy'
import { Auth } from './auth/routes'
import { COMMANDS, runCommand } from './auth/cli'
import { EventHub } from './events'
import { createRequestListener } from './http'
import { isLoopback, readOptions } from './options'
import { serverPathPolicy } from './auth/paths'
import { EncryptedSecretStore } from './auth/secrets'
import { Proxies } from './auth/proxy'
import { trashInDataDir } from './trash'

const LOOPBACK_HOSTS = ['localhost', '127.0.0.1', '[::1]']

async function main(): Promise<void> {
  const [command, ...rest] = process.argv.slice(2)
  const cliCommand = COMMANDS.find((name) => name === command)
  if (cliCommand) return runCommand(cliCommand, rest, process.env)

  const options = readOptions(process.argv.slice(2), process.env)
  if (options.devNoAuth) {
    if (!isLoopback(options.host)) throw new Error('--dev-no-auth only listens on a loopback address')
    if (existsSync(join(options.dataDir, 'auth.json'))) {
      throw new Error(`--dev-no-auth refuses a data folder with an account in it: ${options.dataDir}`)
    }
  }

  await mkdir(options.dataDir, { recursive: true, mode: 0o700 })
  const auth = options.devNoAuth ? null : await Auth.open(options.dataDir, options.sessionTtlHours * 3600_000)
  const events = new EventHub()
  const pathPolicy = auth ? serverPathPolicy(options.dataDir, () => auth.roots) : unrestrictedPathPolicy()
  const secretStore = auth ? new EncryptedSecretStore(options.dataDir) : undefined
  const notAvailable = async (): Promise<never> => {
    throw new Error('Not available in the browser.')
  }
  const backend = await createBackend({
    userDataPath: options.dataDir,
    appVersion: version,
    logsPath: join(options.dataDir, 'logs'),
    send: events.send,
    trashItem: trashInDataDir(options.dataDir, pathPolicy.check),
    // The server cannot open a browser; the tab offers the link instead.
    openExternal: async (url) => {
      events.send('upload:notify', { level: 'info', message: 'The group page is ready.', url, durationMs: 0 })
    },
    pickSavePath: notAvailable,
    pickDirectory: notAvailable,
    pickFile: notAvailable,
    revealPath: notAvailable,
    openPath: notAvailable,
    checkForUpdates: () => checkForUpdate({ currentVersion: version }),
    pathPolicy,
    toolPaths: options.toolPaths,
    secretStore
  })
  if (auth && secretStore) {
    auth.onUnlock = async (dataKey) => {
      secretStore.unlock(dataKey)
      await backend.reloadConfig()
    }
  }

  const staticDir = join(__dirname, '../renderer')
  const server = createServer(
    createRequestListener({
      backend,
      events,
      staticDir: existsSync(join(staticDir, 'index.html')) ? staticDir : undefined,
      allowedHosts: options.devNoAuth ? [...LOOPBACK_HOSTS, options.host.toLowerCase()] : options.allowedHosts,
      proxies: new Proxies(options.trustedProxies),
      auth,
      logPath: diagnosticLogPath
    })
  )
  server.listen(options.port, options.host, () => {
    const host = options.host.includes(':') ? `[${options.host}]` : options.host
    const url = `http://${host}:${options.port}`
    console.log(`Gravlax ${version} listening on ${url}`)
    console.log(`Data folder: ${options.dataDir}`)
    if (options.devNoAuth) console.log('Auth is off (--dev-no-auth).')
    if (auth?.setupToken) {
      console.log(
        [
          '',
          '='.repeat(64),
          ` No account yet. Open ${url} (or the address you reach it by)`,
          ' and enter this setup token. A restart makes a new one.',
          '',
          ` ${auth.setupToken}`,
          '='.repeat(64),
          ''
        ].join('\n')
      )
    }
  })

  // Persisting is debounced; flush it so a stop does not lose the last edit.
  let stopping = false
  const stop = (): void => {
    if (stopping) return
    stopping = true
    events.close()
    auth?.stop()
    server.close()
    void backend.flushPersist().finally(() => process.exit(0))
  }
  process.on('SIGINT', stop)
  process.on('SIGTERM', stop)
}

main().catch((err: unknown) => {
  console.error(`gravlax-server: ${err instanceof Error ? err.message : String(err)}`)
  process.exit(1)
})
