import type { Config } from '@shared/types/config'
import type { HealthRow, UploadTrackerId } from '@shared/types'
import { TRACKER_AUTH_MODES } from '@shared/trackers'
import { trackerHealthRowId, type TrackerAuthMode } from '@shared/upload/validation'

type Entry = { key: string; revision: number; row?: HealthRow; checkedAt?: number }

/** The settings one tracker health row depends on. */
export function trackerRowSettings(cfg: Config, id: UploadTrackerId, mode: TrackerAuthMode): string {
  const { enabled, siteUrl, apiKey, sessionCookie } = cfg.trackers[id]
  return JSON.stringify([enabled, siteUrl, mode === 'api' ? apiKey : sessionCookie])
}

/** Health belongs to the current credentials, not to a page or upload. */
class TrackerHealthStore {
  private entries = new Map<string, Entry>()
  private listeners = new Set<() => void>()

  row(cfg: Config, id: UploadTrackerId, mode: TrackerAuthMode): HealthRow | undefined {
    const entry = this.entries.get(trackerHealthRowId(id, mode))
    return entry?.key === trackerRowSettings(cfg, id, mode) ? entry.row : undefined
  }

  rows(cfg: Config, id: UploadTrackerId): HealthRow[] {
    return TRACKER_AUTH_MODES
      .map((mode) => this.row(cfg, id, mode))
      .filter((row): row is HealthRow => Boolean(row))
  }

  ready(cfg: Config, id: UploadTrackerId): boolean {
    const rows = this.rows(cfg, id)
    return cfg.trackers[id].enabled && rows.length === 2 && rows.every((row) => row.status === 'available')
  }

  /** Both auth modes passed for the current settings within maxAgeMs. */
  freshReady(cfg: Config, id: UploadTrackerId, maxAgeMs: number, now = Date.now()): boolean {
    if (!cfg.trackers[id].enabled) return false
    return TRACKER_AUTH_MODES.every((mode) => {
      const entry = this.entries.get(trackerHealthRowId(id, mode))
      return (
        entry?.key === trackerRowSettings(cfg, id, mode) &&
        entry.row?.status === 'available' &&
        entry.checkedAt !== undefined &&
        now - entry.checkedAt < maxAgeMs
      )
    })
  }

  /** The row has a finished result for the current settings. */
  complete(cfg: Config, id: UploadTrackerId, mode: TrackerAuthMode): boolean {
    const row = this.row(cfg, id, mode)
    return Boolean(row) && row!.status !== 'checking'
  }

  begin(cfg: Config, id: UploadTrackerId, mode: TrackerAuthMode): number {
    const rowId = trackerHealthRowId(id, mode)
    const revision = (this.entries.get(rowId)?.revision ?? 0) + 1
    this.entries.set(rowId, { key: trackerRowSettings(cfg, id, mode), revision })
    this.emit()
    return revision
  }

  record(cfg: Config, id: UploadTrackerId, mode: TrackerAuthMode, revision: number, row: HealthRow): void {
    const entry = this.entries.get(trackerHealthRowId(id, mode))
    if (!entry || entry.key !== trackerRowSettings(cfg, id, mode) || entry.revision !== revision) return
    entry.row = { ...row }
    entry.checkedAt = row.status === 'available' ? Date.now() : undefined
    this.emit()
  }

  /** Used after a pre-submit check, including when a caller supplies its own probe. */
  recordResult(cfg: Config, id: UploadTrackerId, rows: readonly HealthRow[]): void {
    for (const mode of TRACKER_AUTH_MODES) {
      const row = rows.find((candidate) => candidate.id === trackerHealthRowId(id, mode))
      if (row) this.record(cfg, id, mode, this.begin(cfg, id, mode), row)
    }
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  reset(): void {
    this.entries.clear()
    this.emit()
  }

  private emit(): void {
    for (const listener of this.listeners) listener()
  }
}

export const trackerHealthStore = new TrackerHealthStore()
