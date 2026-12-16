import { createHash, createHmac } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { utils, type ServerHostKeyAlgorithm } from 'ssh2'

function matches(patterns: string, host: string): boolean {
  if (patterns.startsWith('|1|')) {
    const [, , salt, hash] = patterns.split('|')
    return Boolean(salt && hash &&
      createHmac('sha1', Buffer.from(salt, 'base64')).update(host).digest('base64') === hash)
  }
  let matched = false
  for (const pattern of patterns.split(',')) {
    const negative = pattern.startsWith('!')
    const name = negative ? pattern.slice(1) : pattern
    const glob = name.replace(/[.+^${}()|[\]\\]/g, '\\$&').replaceAll('*', '.*').replaceAll('?', '.')
    if (new RegExp(`^${glob}$`, 'i').test(host)) {
      if (negative) return false
      matched = true
    }
  }
  return matched
}

async function readHosts(file: string, host: string) {
  let contents = ''
  try {
    contents = await readFile(file, 'utf8')
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err
  }
  const entries = []
  for (const line of contents.split('\n')) {
    const fields = line.trim().split(/\s+/)
    const marker = fields[0]?.startsWith('@') ? fields.shift() : undefined
    const [names, type, key] = fields
    if (!names || names.startsWith('#') || !matches(names, host)) continue
    if (!type || !key) throw new Error(`Invalid entry for ${host} in ${file}`)
    entries.push({ marker, type, key: Buffer.from(key, 'base64') })
  }
  return entries
}

export async function knownHosts(hostname: string, port: number) {
  if (!/^[a-zA-Z0-9_.:%-]+$/.test(hostname) || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('Invalid SFTP host or port')
  }
  const name = hostname.toLowerCase()
  const host = port === 22 ? name : `[${name}]:${port}`
  const file = join(homedir(), '.ssh', 'known_hosts')
  const entries = await readHosts(file, host)
  const types = new Set(entries.filter(e => !e.marker).map(e => e.type))
  const preferred: ServerHostKeyAlgorithm[] = []
  if (types.has('ssh-ed25519')) preferred.push('ssh-ed25519')
  for (const bits of [256, 384, 521] as const) {
    const type = `ecdsa-sha2-nistp${bits}` as const
    if (types.has(type)) preferred.push(type)
  }
  if (types.has('ssh-rsa')) preferred.push('rsa-sha2-512', 'rsa-sha2-256', 'ssh-rsa')
  // ssh2 skips algorithms already in its list when prepending.
  const algorithms = preferred.length ? { remove: preferred, prepend: preferred, append: [] } : undefined

  function verificationError(blob: Buffer): string | undefined {
    if (entries.some(e => e.marker === '@revoked' && e.key.equals(blob))) {
      return `REVOKED SSH HOST KEY for ${host}. Check ${file}`
    }
    const parsed = utils.parseKey(blob)
    if (parsed instanceof Error) return 'Invalid SSH host key'
    if (entries.some(e => !e.marker && e.type === parsed.type && e.key.equals(blob))) return

    const fingerprint = 'SHA256:' + createHash('sha256').update(blob).digest('base64').replace(/=$/, '')
    const reason = entries.length ? 'SSH HOST KEY CHANGED' : 'Unknown SSH host'
    return `${reason} for ${host}. Received ${fingerprint}. Verify with your provider before updating ${file}.`
  }
  return { algorithms, verificationError }
}
