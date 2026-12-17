import { createHash, createHmac } from 'node:crypto'
import type { AddressInfo } from 'node:net'
import { Server, utils } from 'ssh2'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { defaultConfig } from '@main/core/config/defaults'
import { testSeedboxConnection } from '../sftp'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { knownHosts } from '../knownHosts'

vi.mock('node:os', async (original) => ({
  ...await original<typeof import('node:os')>(),
  homedir: () => home
}))

let home: string
let file: string
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'gravlax-ssh-'))
  file = join(home, '.ssh', 'known_hosts')
})
afterEach(async () => {
  await rm(home, { recursive: true, force: true })
})

it('rejects unknown and changed keys before authentication and allows trusted rekeying', async () => {
  const key = utils.generateKeyPairSync('ed25519')
  const blob = Buffer.from(key.public.split(' ')[1]!, 'base64')
  const fingerprint = 'SHA256:' + createHash('sha256').update(blob).digest('base64').slice(0, -1)
  const alternate = utils.generateKeyPairSync('ecdsa', { bits: 256 })
  const methods: string[] = []
  const server = new Server({ hostKeys: [key.private, alternate.private] }, (client) => {
    client.on('error', () => {}).on('authentication', (ctx) => {
      methods.push(ctx.method)
      if (ctx.method === 'password' && ctx.password === 'secret') ctx.accept()
      else ctx.reject()
    }).on('ready', () => {
      client.on('session', (accept) => {
        accept().on('sftp', (open) => {
          const sftp = open()
          sftp.on('STAT', (id) => {
            client.rekey(() => sftp.attrs(id, { mode: 0o40755, uid: 0, gid: 0, size: 0, atime: 0, mtime: 0 }))
          })
        })
      })
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  try {
    const cfg = {
      ...defaultConfig().transfer, host: '127.0.0.1', port: (server.address() as AddressInfo).port,
      username: 'test', password: 'secret', remotePath: '/seed'
    }
    expect(await testSeedboxConnection(cfg)).toMatchObject({
      ok: false, error: expect.stringContaining(fingerprint)
    })
    expect(methods).toEqual([])
    await expect(readFile(file)).rejects.toMatchObject({ code: 'ENOENT' })

    const prefix = `[127.0.0.1]:${cfg.port} ssh-ed25519 `
    await mkdir(join(home, '.ssh'))
    await writeFile(file, prefix + blob.toString('base64'))
    expect(await testSeedboxConnection(cfg)).toMatchObject({ ok: true })
    expect(methods).toContain('password')

    await writeFile(file, `[127.0.0.1]:${cfg.port} ${alternate.public}`)
    expect(await testSeedboxConnection(cfg)).toMatchObject({ ok: true })

    methods.length = 0
    const changed = prefix + utils.generateKeyPairSync('ed25519').public.split(' ')[1]
    await writeFile(file, changed)
    expect(await testSeedboxConnection(cfg)).toMatchObject({
      ok: false, error: expect.stringContaining('HOST KEY CHANGED')
    })
    expect(methods).toEqual([])
    expect(await readFile(file, 'utf8')).toBe(changed)
  } finally {
    server.close()
  }
})

it('matches hashed hosts and respects revocation without modifying known_hosts', async () => {
  const key = utils.generateKeyPairSync('ed25519').public
  const blob = Buffer.from(key.split(' ')[1]!, 'base64')
  const salt = Buffer.alloc(20, 1)
  const hash = createHmac('sha1', salt).update('example.org').digest('base64')
  const entry = `|1|${salt.toString('base64')}|${hash} ${key}`
  await mkdir(join(home, '.ssh'))
  await writeFile(file, entry)
  expect((await knownHosts('EXAMPLE.org', 22)).verificationError(blob)).toBeUndefined()
  const existing = entry + '\n@revoked *.org,!other.org ' + key.trim()
  await writeFile(file, existing)
  expect((await knownHosts('example.org', 22)).verificationError(blob)).toContain('REVOKED')
  expect((await knownHosts('other.org', 22)).verificationError(blob)).toContain('Unknown SSH host')
  expect(await readFile(file, 'utf8')).toBe(existing)
})
