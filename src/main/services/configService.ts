import type { Config, SectionID, ValidationIssue } from '@shared/types/config'
import {
  defaultConfig,
  gravlaxConfigPath,
  loadConfig,
  normalizeDirectories,
  normalizeTools,
  resetSection,
  saveConfig,
  validate
} from '@main/core/config'
import { diagnosticError, logDiagnostic } from '@main/core/diagnosticLog'
import { normalizeTrackerHosts } from '@shared/config/trackers'

/** Where the secret config fields live. The desktop keeps them in config.json; the server encrypts them. */
export interface SecretStore {
  /** Fills the secret fields of the config read from config.json. */
  read(cfg: Config): Promise<Config>
  /** Stores the secret fields and returns what to write to config.json. */
  write(cfg: Config): Promise<Config>
}

export const plainSecretStore: SecretStore = {
  read: async (cfg) => cfg,
  write: async (cfg) => cfg
}

export class ConfigService {
  private cfg: Config = defaultConfig()
  private readonly path: string
  private loaded = false
  private revision = 0

  constructor(
    private readonly userDataPath: string,
    private readonly secrets: SecretStore = plainSecretStore
  ) {
    this.path = gravlaxConfigPath(userDataPath)
  }

  get(): Config {
    return structuredClone(this.cfg)
  }

  pathFor(): string {
    return this.path
  }

  async ensureLoaded(): Promise<Config> {
    if (this.loaded) {
      return this.get()
    }
    this.cfg = await loadConfig(this.path, (cfg) => this.secrets.read(cfg))
    this.loaded = true
    return this.get()
  }

  /**
   * Reads the config again once the secret store can decrypt, and writes both
   * files back. That also moves secrets found in plain text into the store.
   */
  async reload(): Promise<void> {
    this.cfg = await loadConfig(this.path, (cfg) => this.secrets.read(cfg))
    this.loaded = true
    this.revision += 1
    await this.write(this.cfg)
  }

  async save(cfg: Config): Promise<{ ok: true } | { ok: false; issues: ValidationIssue[] }> {
    const { config: normalized, issues } = this.prepare(cfg)
    if (issues.length > 0) {
      logDiagnostic('config_save_rejected', { issueCount: issues.length })
      return { ok: false, issues }
    }
    try {
      await this.write(normalized)
    } catch (error) {
      logDiagnostic('config_save_failed', diagnosticError(error))
      throw error
    }
    this.cfg = normalized
    this.revision += 1
    logDiagnostic('config_save_complete', { configRevision: this.revision })
    return { ok: true }
  }

  prepare(cfg: Config): { config: Config; issues: ValidationIssue[] } {
    const normalized = normalizeTrackerHosts(cfg)
    normalized.directories = normalizeDirectories(cfg.directories, cfg.directories)
    normalized.tools = normalizeTools(cfg.tools, cfg.tools)
    const issues = validate(normalized)
    return { config: normalized, issues }
  }

  /**
   * Applies a trusted startup change before trying to persist it.
   * If the write fails, the running app still uses the new form and retries on
   * the next launch because the old file remains on disk.
   */
  async applyStartupUpdate(update: (cfg: Config) => Config): Promise<boolean> {
    await this.ensureLoaded()
    const current = this.get()
    const next = update(current)
    if (JSON.stringify(next) === JSON.stringify(current)) return false

    this.cfg = structuredClone(next)
    this.revision += 1
    try {
      await this.write(this.cfg)
    } catch (error) {
      logDiagnostic('config_startup_update_failed', diagnosticError(error))
      throw error
    }
    logDiagnostic('config_startup_update_complete', { configRevision: this.revision })
    return true
  }

  /** The config with one section at its defaults. Nothing changes until it is saved. */
  reset(section: SectionID): Config {
    return resetSection(this.get(), section)
  }

  validate(cfg: Config): ValidationIssue[] {
    return validate(cfg)
  }

  private async write(cfg: Config): Promise<void> {
    await saveConfig(this.path, await this.secrets.write(cfg))
  }
}
