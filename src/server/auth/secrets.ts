import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import type { Config } from '@shared/types/config'
import { SECRET_FIELDS, secretValue, setSecretValue } from '@shared/config/secrets'
import { writeFileAtomic } from '@main/core/appdata/writeFileAtomic'
import type { SecretStore } from '@main/services/configService'

const KEY_AAD = Buffer.from('gravlax data key')

/** The key that encrypts the secret config fields. */
export function newDataKey(): Buffer {
  return randomBytes(32)
}

/** AES-256-GCM of the data key: nonce | ciphertext | tag, base64url. */
export function wrapKey(dataKey: Buffer, wrappingKey: Buffer): string {
  return seal(dataKey, wrappingKey, KEY_AAD)
}

/** Throws when the wrapping key is wrong. */
export function unwrapKey(wrapped: string, wrappingKey: Buffer): Buffer {
  return open(wrapped, wrappingKey, KEY_AAD)
}

const fileSchema = z.object({ version: z.literal(1), fields: z.record(z.string(), z.string()) })

export function secretsPath(dataDir: string): string {
  return join(dataDir, 'secrets.json')
}

/**
 * Keeps the secret config fields in `secrets.json`, each encrypted with the data
 * key and tied to its field name. Until a login hands over the key, reads and
 * writes pass config.json through as it is.
 */
export class EncryptedSecretStore implements SecretStore {
  private key: Buffer | null = null

  constructor(private readonly dataDir: string) {}

  unlock(key: Buffer): void {
    this.key = key
  }

  async read(cfg: Config): Promise<Config> {
    if (!this.key) return cfg
    const stored = await this.load(this.key)
    const next = structuredClone(cfg)
    for (const field of SECRET_FIELDS) {
      // A value still in config.json came from a desktop copy, so it is newer.
      if (secretValue(next, field) === '' && stored[field]) setSecretValue(next, field, stored[field])
    }
    return next
  }

  async write(cfg: Config): Promise<Config> {
    if (!this.key) return cfg
    const fields: Record<string, string> = {}
    const blank = structuredClone(cfg)
    for (const field of SECRET_FIELDS) {
      const value = secretValue(cfg, field)
      if (value !== '') fields[field] = seal(Buffer.from(value, 'utf8'), this.key, Buffer.from(field))
      setSecretValue(blank, field, '')
    }
    await writeFileAtomic(secretsPath(this.dataDir), `${JSON.stringify({ version: 1, fields }, null, 2)}\n`)
    return blank
  }

  private async load(key: Buffer): Promise<Record<string, string>> {
    let text: string
    try {
      text = await readFile(secretsPath(this.dataDir), 'utf8')
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return {}
      throw err
    }
    let fields: Record<string, string>
    try {
      fields = fileSchema.parse(JSON.parse(text)).fields
    } catch {
      console.warn('secrets.json is damaged; enter your secrets again in Settings')
      return {}
    }
    const values: Record<string, string> = {}
    for (const [field, sealed] of Object.entries(fields)) {
      if (!SECRET_FIELDS.includes(field)) continue
      try {
        values[field] = open(sealed, key, Buffer.from(field)).toString('utf8')
      } catch {
        console.warn(`secrets.json: could not decrypt ${field}; enter it again in Settings`)
      }
    }
    return values
  }
}

/** AES-256-GCM: nonce | ciphertext | tag, base64url. */
function seal(data: Buffer, key: Buffer, aad: Buffer): string {
  const nonce = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, nonce).setAAD(aad)
  const body = Buffer.concat([cipher.update(data), cipher.final()])
  return Buffer.concat([nonce, body, cipher.getAuthTag()]).toString('base64url')
}

function open(sealed: string, key: Buffer, aad: Buffer): Buffer {
  const data = Buffer.from(sealed, 'base64url')
  const decipher = createDecipheriv('aes-256-gcm', key, data.subarray(0, 12)).setAAD(aad)
  decipher.setAuthTag(data.subarray(-16))
  return Buffer.concat([decipher.update(data.subarray(12, -16)), decipher.final()])
}
