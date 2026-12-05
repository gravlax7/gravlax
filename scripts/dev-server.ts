// Runs the server (rebuilt and restarted on change) with auth off, plus Vite
// for the renderer, which proxies /api to the server.
import { spawn, spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import solid from '@solidjs/vite-plugin'
import { createServer } from 'vite'

const extraArgs = process.argv.slice(2)
// Vite proxies to the server, so it must know a --port passed through.
const portFlag = extraArgs.indexOf('--port')
const SERVER_PORT = portFlag >= 0 ? Number(extraArgs.splice(portFlag, 2)[1]) : 7480

const build = ['vite', 'build', '-c', 'vite.server.config.ts']
if (spawnSync('npx', build, { stdio: 'inherit' }).status !== 0) process.exit(1)

const children = [
  spawn('npx', [...build, '--watch', '--emptyOutDir', 'false'], { stdio: 'inherit' }),
  spawn(
    'node',
    ['--watch-path=out/server', 'out/server/index.js', '--dev-no-auth', '--port', String(SERVER_PORT), ...extraArgs],
    { stdio: 'inherit' }
  )
]

const vite = await createServer({
  configFile: false,
  root: resolve('src/renderer'),
  plugins: [solid()],
  resolve: {
    alias: {
      '@renderer': resolve('src/renderer'),
      '@shared': resolve('src/shared')
    }
  },
  server: {
    host: '127.0.0.1',
    // Keep the browser's Host header so the server's Origin check passes.
    proxy: { '/api': { target: `http://127.0.0.1:${SERVER_PORT}`, changeOrigin: false } }
  }
})
await vite.listen()
vite.printUrls()

const stop = (): void => {
  for (const child of children) child.kill('SIGINT')
  void vite.close().finally(() => process.exit(0))
}
process.on('SIGINT', stop)
process.on('SIGTERM', stop)
