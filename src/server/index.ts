import { createServer } from 'node:http'
import { existsSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { version } from '../../package.json'
import { createBackend } from '@main/backend'
import { diagnosticLogPath } from '@main/core/diagnosticLog'
import { checkForUpdate } from '@main/services/updateCheck'
import { unrestrictedPathPolicy } from '@main/services/pathPolicy'
import { EventHub } from './events'
import { createRequestListener } from './http'
import { isLoopback, readOptions } from './options'
import { trashInDataDir } from './trash'

const LOOPBACK_HOSTS = ['localhost', '127.0.0.1', '[::1]']

async function main(): Promise<void> {
  const options = readOptions(process.argv.slice(2), process.env)
  // Until accounts land, the server only runs as a local dev tool.
  if (!options.devNoAuth) throw new Error('accounts are not built yet; start with --dev-no-auth')
  if (!isLoopback(options.host)) throw new Error('--dev-no-auth only listens on a loopback address')
  if (existsSync(join(options.dataDir, 'auth.json'))) {
    throw new Error(`--dev-no-auth refuses a data folder with an account in it: ${options.dataDir}`)
  }

  await mkdir(options.dataDir, { recursive: true })
  const events = new EventHub()
  const notAvailable = async (): Promise<never> => {
    throw new Error('Not available in the browser.')
  }
  const backend = await createBackend({
    userDataPath: options.dataDir,
    appVersion: version,
    logsPath: join(options.dataDir, 'logs'),
    send: events.send,
    trashItem: trashInDataDir(options.dataDir),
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
    pathPolicy: unrestrictedPathPolicy(),
    toolPaths: options.toolPaths
  })

  const staticDir = join(__dirname, '../renderer')
  const server = createServer(
    createRequestListener({
      backend,
      events,
      staticDir: existsSync(join(staticDir, 'index.html')) ? staticDir : undefined,
      allowedHosts: options.devNoAuth ? LOOPBACK_HOSTS : options.allowedHosts,
      logPath: diagnosticLogPath
    })
  )
  server.listen(options.port, options.host, () => {
    const host = options.host.includes(':') ? `[${options.host}]` : options.host
    console.log(`Gravlax ${version} listening on http://${host}:${options.port}`)
    console.log(`Data folder: ${options.dataDir}`)
    if (options.devNoAuth) console.log('Auth is off (--dev-no-auth).')
  })

  // Persisting is debounced; flush it so a stop does not lose the last edit.
  let stopping = false
  const stop = (): void => {
    if (stopping) return
    stopping = true
    events.close()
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
