import type { Config } from '@shared/types/config'
import { sections } from './sections'

/** Every secret config field as `section.path`, e.g. `trackers.redacted.apiKey`: the Settings fields marked sensitive. */
export const SECRET_FIELDS: readonly string[] = sections().flatMap((section) =>
  section.fields.filter((field) => field.sensitive).map((field) => `${section.id}.${field.name}`)
)

export function secretValue(cfg: Config, field: string): string {
  const value = field.split('.').reduce<unknown>((node, key) => (node as Record<string, unknown> | undefined)?.[key], cfg)
  return typeof value === 'string' ? value : ''
}

/** Sets a secret field in place. */
export function setSecretValue(cfg: Config, field: string, value: string): void {
  const keys = field.split('.')
  const last = keys.pop()!
  const parent = keys.reduce<Record<string, unknown>>((node, key) => node[key] as Record<string, unknown>, cfg as never)
  parent[last] = value
}

/** A copy with every secret blank, and the fields that had a value. This is all the UI ever gets. */
export function hideSecrets(cfg: Config): { config: Config; secretsSet: string[] } {
  const config = structuredClone(cfg)
  const secretsSet = SECRET_FIELDS.filter((field) => secretValue(cfg, field) !== '')
  for (const field of secretsSet) setSecretValue(config, field, '')
  return { config, secretsSet }
}

/** A copy where a blank (or marked) secret keeps its current value, unless the field is in `clear`. */
export function keepSecrets(next: Config, current: Config, clear: readonly string[] = []): Config {
  const config = unmarkSecrets(next)
  for (const field of SECRET_FIELDS) {
    if (secretValue(config, field) === '' && !clear.includes(field)) setSecretValue(config, field, secretValue(current, field))
  }
  return config
}

/** Stands in for a saved secret the UI can't see. Never saved: `keepSecrets` reads it as blank. */
const MARK = '\u0000set'

/** A copy with each blank secret in `secretsSet` marked, for checks that only ask whether a secret is set. */
export function markSecrets(cfg: Config, secretsSet: readonly string[]): Config {
  const config = structuredClone(cfg)
  for (const field of secretsSet) {
    if (SECRET_FIELDS.includes(field) && secretValue(config, field) === '') setSecretValue(config, field, MARK)
  }
  return config
}

export function isSecretMark(value: string): boolean {
  return value === MARK
}

/** A copy with the marks from `markSecrets` blank again. */
export function unmarkSecrets(cfg: Config): Config {
  const config = structuredClone(cfg)
  for (const field of SECRET_FIELDS) if (secretValue(config, field) === MARK) setSecretValue(config, field, '')
  return config
}
