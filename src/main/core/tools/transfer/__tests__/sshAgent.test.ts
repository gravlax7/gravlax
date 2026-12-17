import { Client } from 'ssh2'
import { afterEach, expect, it, vi } from 'vitest'
import { defaultConfig } from '@main/core/config/defaults'
import { testSeedboxConnection } from '../sftp'

const config = { ...defaultConfig().transfer, host: 'localhost', username: 'test' }

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

function mockConnection() {
  return vi.spyOn(Client.prototype, 'connect').mockImplementation(() => {
    throw new Error('stop before networking')
  })
}

it('uses the agent socket without falling back to saved credentials', async () => {
  vi.stubEnv('SSH_AUTH_SOCK', '/test/agent')
  const connect = mockConnection()
  await testSeedboxConnection({
    ...config, useAgent: true, password: 'secret', privateKeyPath: 'missing'
  })
  const options = connect.mock.calls[0]![0]
  expect(options.agent).toBe('/test/agent')
  expect(options.readyTimeout).toBe(60_000)
  expect(options.password).toBeUndefined()
  expect(options.privateKey).toBeUndefined()
})

it('ignores the agent by default', async () => {
  vi.stubEnv('SSH_AUTH_SOCK', '/test/agent')
  const connect = mockConnection()
  await testSeedboxConnection({ ...config, password: 'secret' })
  const options = connect.mock.calls[0]![0]
  expect(options.password).toBe('secret')
  expect(options.readyTimeout).toBe(5000)
  expect(options.agent).toBeUndefined()
})

it('uses the Windows OpenSSH pipe or reports an unavailable agent', async () => {
  vi.stubEnv('SSH_AUTH_SOCK', undefined)
  const connect = mockConnection()
  const result = await testSeedboxConnection({ ...config, useAgent: true })
  if (process.platform === 'win32') {
    expect(connect.mock.calls[0]![0].agent).toBe(String.raw`\\.\pipe\openssh-ssh-agent`)
  } else {
    expect(connect).not.toHaveBeenCalled()
    expect(result).toMatchObject({ ok: false, error: expect.stringContaining('SSH_AUTH_SOCK') })
  }
})
