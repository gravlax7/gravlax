import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Config } from '@shared/types/config'
import { SECRET_FIELDS, hideSecrets, keepSecrets } from '@shared/config/secrets'
import { defaultConfig, gravlaxConfigPath, saveConfig } from '@main/core/config'
import { ConfigService } from '@main/services/configService'
import { unrestrictedPathPolicy } from '@main/services/pathPolicy'
import { createHandlers, type HandlerDeps } from '@main/handlers'
import { EncryptedSecretStore, newDataKey, secretsPath } from '../auth/secrets'
import { Auth } from '../auth/routes'

const PASSWORD = 'correct horse battery'
const SECRET_TEXT = ['red-key', 'red-cookie', 'discogs-token', 'sftp-pass']

let dir: string
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'gravlax-secrets-'))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

function withSecrets(): Config {
  const cfg = defaultConfig()
  Object.assign(cfg.trackers.redacted, {
    enabled: true,
    siteUrl: 'tracker.example',
    announceUrl: 'announce.example',
    apiKey: 'red-key',
    sessionCookie: 'red-cookie',
    // Only valid while the API key is set.
    coverImageHost: 'redacted'
  })
  cfg.metadataProviders.discogs.token = 'discogs-token'
  cfg.transfer.password = 'sftp-pass'
  return cfg
}

function storeWith(key: Buffer | null): EncryptedSecretStore {
  const store = new EncryptedSecretStore(dir)
  if (key) store.unlock(key)
  return store
}

async function load(key: Buffer | null): Promise<Config> {
  return new ConfigService(dir, storeWith(key)).ensureLoaded()
}

const configText = () => readFile(gravlaxConfigPath(dir), 'utf8')

describe('secret fields', () => {
  it('lists the sensitive Settings fields', () => {
    expect([...SECRET_FIELDS].sort()).toEqual(
      [
        'imageHosts.imgbb.apiKey',
        'imageHosts.ptscreens.apiKey',
        'imageHosts.thesungod.apiKey',
        'metadataProviders.discogs.token',
        'torrentClient.apiKey',
        'torrentClient.basicAuthPassword',
        'torrentClient.password',
        'trackers.orpheus.apiKey',
        'trackers.orpheus.sessionCookie',
        'trackers.redacted.apiKey',
        'trackers.redacted.sessionCookie',
        'transfer.password'
      ].sort()
    )
  })

  it('hides them, and keeps a blank one unless it is cleared', () => {
    const { config, secretsSet } = hideSecrets(withSecrets())
    expect(SECRET_TEXT.some((text) => JSON.stringify(config).includes(text))).toBe(false)
    expect(secretsSet.sort()).toEqual(
      ['metadataProviders.discogs.token', 'trackers.redacted.apiKey', 'trackers.redacted.sessionCookie', 'transfer.password'].sort()
    )

    config.transfer.password = 'new-pass'
    const kept = keepSecrets(config, withSecrets(), ['metadataProviders.discogs.token'])
    expect(kept.trackers.redacted.apiKey).toBe('red-key')
    expect(kept.transfer.password).toBe('new-pass')
    expect(kept.metadataProviders.discogs.token).toBe('')
  })
})

describe('EncryptedSecretStore', () => {
  it('round-trips through secrets.json and leaves config.json blank', async () => {
    const key = newDataKey()
    const service = new ConfigService(dir, storeWith(key))
    await service.ensureLoaded()
    expect(await service.save(withSecrets())).toEqual({ ok: true })

    const files = `${await configText()}${await readFile(secretsPath(dir), 'utf8')}`
    for (const text of SECRET_TEXT) expect(files).not.toContain(text)

    const loaded = await load(key)
    expect(loaded.trackers.redacted).toMatchObject({ apiKey: 'red-key', sessionCookie: 'red-cookie', coverImageHost: 'redacted' })
    expect(loaded.transfer.password).toBe('sftp-pass')
  })

  it('reads nothing before unlock, with another key, or from a value moved to another field', async () => {
    const key = newDataKey()
    await new ConfigService(dir, storeWith(key)).save(withSecrets())
    expect((await load(null)).trackers.redacted.apiKey).toBe('')

    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect((await load(newDataKey())).trackers.redacted.apiKey).toBe('')

    const file = JSON.parse(await readFile(secretsPath(dir), 'utf8'))
    file.fields['trackers.orpheus.apiKey'] = file.fields['trackers.redacted.apiKey']
    await writeFile(secretsPath(dir), JSON.stringify(file))
    expect((await load(key)).trackers.orpheus.apiKey).toBe('')
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('trackers.orpheus.apiKey'))
    warn.mockRestore()
  })

  it('moves plain-text secrets out of config.json once unlocked', async () => {
    await saveConfig(gravlaxConfigPath(dir), withSecrets())
    const store = storeWith(null)
    const service = new ConfigService(dir, store)
    await service.ensureLoaded()
    expect(await configText()).toContain('red-key')

    store.unlock(newDataKey())
    await service.reload()
    expect(service.get().trackers.redacted.apiKey).toBe('red-key')
    for (const text of SECRET_TEXT) expect(await configText()).not.toContain(text)
    expect(Object.keys(JSON.parse(await readFile(secretsPath(dir), 'utf8')).fields)).toHaveLength(4)
  })
})

describe('unlock on login', () => {
  it('hands over the data key on setup and on the first login only', async () => {
    const setup = await Auth.open(dir, 60_000)
    const onSetup = vi.fn(async (_key: Buffer) => {})
    setup.onUnlock = onSetup
    await setup.bootstrap({ setupToken: setup.setupToken, username: 'owner', password: PASSWORD }, '127.0.0.1')
    expect(onSetup).toHaveBeenCalledTimes(1)
    setup.stop()

    const auth = await Auth.open(dir, 60_000)
    const onUnlock = vi.fn(async (_key: Buffer) => {})
    auth.onUnlock = onUnlock
    await auth.login({ username: 'owner', password: PASSWORD }, '127.0.0.1')
    await auth.login({ username: 'owner', password: PASSWORD }, '127.0.0.1')
    expect(onUnlock).toHaveBeenCalledTimes(1)
    expect(onUnlock).toHaveBeenCalledWith(onSetup.mock.calls[0]![0])
    auth.stop()
  })
})

describe('config handlers', () => {
  async function handlers() {
    const configService = new ConfigService(dir)
    await configService.ensureLoaded()
    await configService.save(withSecrets())
    const table = createHandlers({
      userDataPath: dir,
      configService,
      host: { pathPolicy: unrestrictedPathPolicy() }
    } as unknown as HandlerDeps)
    return { table, configService }
  }

  it('never sends a secret to the UI', async () => {
    const { table, configService } = await handlers()
    const loaded = await table['config:load']()
    const reset = await table['config:resetSection']('directories')
    for (const text of SECRET_TEXT) expect(JSON.stringify([loaded, reset])).not.toContain(text)
    expect(loaded.secretsSet).toContain('trackers.redacted.apiKey')
    // A reset only changes the live config once it is saved.
    await table['config:resetSection']('trackers')
    expect(configService.get().trackers.redacted.apiKey).toBe('red-key')
  })

  it('keeps a blank secret on save and empties the ones listed in clearSecrets', async () => {
    const { table, configService } = await handlers()
    const { config } = await table['config:load']()
    config.metadataProviders.discogs.enabled = false
    expect(await table['config:save'](config, { clearSecrets: ['metadataProviders.discogs.token'] })).toEqual({ ok: true })
    expect(configService.get().trackers.redacted.apiKey).toBe('red-key')
    expect(configService.get().metadataProviders.discogs.token).toBe('')
  })
})
