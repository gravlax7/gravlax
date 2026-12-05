// Packs out/server and out/renderer into dist/gravlax-server-<version>.tar.gz.
// The bundle has no native modules, so one tarball serves every Linux arch.
import { spawnSync } from 'node:child_process'
import { cp, mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { version } from '../package.json'

const name = `gravlax-server-${version}`
const stage = join('dist', name)

await rm(stage, { recursive: true, force: true })
await mkdir(join(stage, 'out'), { recursive: true })
await cp('out/server', join(stage, 'out/server'), { recursive: true })
await cp('out/renderer', join(stage, 'out/renderer'), { recursive: true })
await cp('scripts/gravlax-server', join(stage, 'gravlax-server'))

const tar = spawnSync('tar', ['-czf', `${name}.tar.gz`, name], { cwd: 'dist', stdio: 'inherit' })
await rm(stage, { recursive: true, force: true })
if (tar.status !== 0) process.exit(1)
console.log(`dist/${name}.tar.gz`)
