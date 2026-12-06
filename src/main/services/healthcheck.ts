import type { Config } from '@shared/types/config'
import type { HealthResult, HealthRow } from '@shared/types'
import { trackerHealthRowId, validateToolHealth, type TrackerAuthMode } from '@shared/upload/validation'
import type { UploadTrackerId } from '@shared/trackers'
import {
  automaticToolResolver,
  type ToolId,
  type ToolResolver
} from '@main/core/tools/binaries'
import { compareToolVersions, probeToolVersion } from '@main/core/tools/versions'
import { providerDefinitions, createProviders } from '@main/core/tools/metadata/providers'
import { healthcheckImageHosts } from '@main/core/tools/imagehosts/health'
import { healthcheckTrackers, trackerHealthRowsReady } from '@main/core/tools/trackers/health'
import { testQBittorrentConnection } from '@main/core/tools/torrentClient'
import { testSeedboxConnection } from '@main/core/tools/transfer'
import { canEnableRedactedImageHost } from '@shared/config/trackers'
import { trackerHealthStore } from './trackerHealthStore'

export type HealthRowReporter = (row: HealthRow) => void
type RowFilter = (rowId: string) => boolean

const everyRow: RowFilter = () => true

const BINARY_CHECKS: Array<{
  id: ToolId
  name: string
  installURL: string
  instructions: string
  minimumVersion?: string
}> = [
  {
    id: 'sox',
    name: 'SoX',
    installURL: 'https://sourceforge.net/projects/sox/',
    instructions: 'Install SoX 14.4.2 or newer and ensure it is available on PATH, or select the binary in Settings → Tools.',
    minimumVersion: '14.4.2'
  },
  {
    id: 'flac',
    name: 'FLAC',
    installURL: 'https://xiph.org/flac/',
    instructions: 'Install FLAC 1.5.0 or newer and ensure it is available on PATH, or select the binary in Settings → Tools.',
    minimumVersion: '1.5.0'
  },
  {
    id: 'metaflac',
    name: 'metaflac',
    installURL: 'https://xiph.org/flac/',
    instructions: 'Install FLAC 1.5.0 or newer and ensure metaflac is available on PATH, or select the binary in Settings → Tools.',
    minimumVersion: '1.5.0'
  },
  {
    id: 'lame',
    name: 'LAME',
    installURL: 'https://lame.sourceforge.io/',
    instructions: 'Install LAME 3.100 or newer and ensure it is available on PATH, or select the binary in Settings → Tools.',
    minimumVersion: '3.100'
  }
]

let nextHealthcheckRunId = 0
let lastHealthResult: HealthResult | null = null
/** The settings each finished row was checked with. Tracker rows keep theirs in trackerHealthStore. */
const checkedSettings = new Map<string, string>()

/** The settings a health row depends on, or undefined when it has no known row. */
function rowSettings(cfg: Config, rowId: string): string | undefined {
  const [kind, name] = rowId.split(':')
  if (kind === 'seedbox') return JSON.stringify(cfg.transfer)
  if (kind === 'torrentClient') {
    const t = cfg.torrentClient
    return JSON.stringify(
      t.useApiKey
        ? [t.enabled, t.url, t.allowInsecureHTTP, true, t.apiKey]
        : [
            t.enabled,
            t.url,
            t.allowInsecureHTTP,
            false,
            t.username,
            t.password,
            t.basicAuthUsername,
            t.basicAuthPassword
          ]
    )
  }
  if (kind === 'img') return JSON.stringify(cfg.imageHosts[name as keyof Config['imageHosts']])
  if (kind === 'bin') return JSON.stringify(cfg.tools[name as ToolId])
  if (kind === 'meta') {
    const definition = providerDefinitions(cfg).find((candidate) => candidate.name === name)
    if (definition) {
      return JSON.stringify([definition.settings, cfg.metadataProviders.requestTimeoutSeconds])
    }
  }
  return undefined
}

/** Rows from the last run whose result still holds for these settings. */
function rowsStillValid(cfg: Config): HealthRow[] {
  return (lastHealthResult?.rows ?? []).filter((row) => {
    if (row.status === 'checking') return false
    const [kind, id, mode] = row.id.split(':')
    if (kind === 'trackers') {
      return trackerHealthStore.complete(cfg, id as UploadTrackerId, mode as TrackerAuthMode)
    }
    const settings = rowSettings(cfg, row.id)
    return settings !== undefined && checkedSettings.get(row.id) === settings
  })
}

export function publishPreSubmitTrackerHealth(cfg: Config, trackerRows: readonly HealthRow[]): HealthResult {
  const rows = new Map((lastHealthResult?.rows ?? []).map((row) => [row.id, row]))
  for (const row of trackerRows) rows.set(row.id, row)
  const allRows = [...rows.values()]
  const result = {
    runId: ++nextHealthcheckRunId,
    overview: overviewFor(cfg, allRows),
    rows: allRows
  }
  lastHealthResult = result
  return result
}

export async function runHealthcheck(
  cfg: Config,
  tools: ToolResolver = automaticToolResolver,
  source: 'startup' | 'settings-save' | 'manual' = 'manual',
  onUpdate?: (result: HealthResult) => void
): Promise<HealthResult> {
  const runId = ++nextHealthcheckRunId
  const rows = new Map<string, HealthRow>()
  const order: string[] = []
  let publishing = false

  const snapshot = (): HealthResult => {
    const allRows = order.filter((id) => rows.has(id)).map((id) => ({ ...rows.get(id)! }))
    const result = { runId, overview: overviewFor(cfg, allRows), rows: allRows }
    if (!lastHealthResult || result.runId >= lastHealthResult.runId) lastHealthResult = result
    return result
  }

  const report: HealthRowReporter = (row) => {
    if (!order.includes(row.id)) order.push(row.id)
    rows.set(row.id, row)
    const settings = rowSettings(cfg, row.id)
    if (row.status !== 'checking' && settings !== undefined) checkedSettings.set(row.id, settings)
    if (publishing) onUpdate?.(snapshot())
  }

  // A settings save re-checks only the rows whose settings changed.
  let want = everyRow
  if (source === 'settings-save') {
    order.push(...(lastHealthResult?.rows ?? []).map((row) => row.id))
    const valid = rowsStillValid(cfg)
    for (const row of valid) report(row)
    const validIds = new Set(valid.map((row) => row.id))
    want = (rowId) => !validIds.has(rowId)
  }

  const tasks = [
    healthcheckTrackers(cfg, undefined, source, report, want),
    healthcheckSeed(cfg, report, want),
    healthcheckImageHosts(cfg, report, want),
    healthcheckMetadata(cfg, report, want),
    healthcheckTools(tools, report, want)
  ]
  publishing = true
  onUpdate?.(snapshot())
  const groups = await Promise.all(tasks)
  for (const row of groups.flat()) report(row)
  return snapshot()
}

function overviewFor(cfg: Config, rows: HealthRow[]): string {
  if (rows.some((row) => row.status === 'checking')) return 'Checking dependencies…'
  const trackerReady = trackerHealthRowsReady(rows.filter((row) => row.group === 'Trackers'))
  const imageReady =
    rows.some((row) => row.group === 'Image Hosts' && row.status === 'available') ||
    (canEnableRedactedImageHost(cfg) &&
      rows.some(
        (row) => row.id === trackerHealthRowId('redacted', 'api') && row.status === 'available'
      ))
  const binaryUnavailable = rows.some(
    (row) => row.id.startsWith('bin:') && (row.status === 'missing' || row.status === 'failing')
  )
  return trackerReady && imageReady && !binaryUnavailable
    ? 'Ready to upload.'
    : 'Not ready to upload.'
}

async function healthcheckMetadata(
  cfg: Config,
  onRow?: HealthRowReporter,
  want = everyRow
): Promise<HealthRow[]> {
  const definitions = providerDefinitions(cfg).filter((definition) => want(`meta:${definition.name}`))
  const providers = createProviders(cfg)
  const byName = new Map(providers.map((p) => [p.name, p]))
  for (const definition of definitions) {
    onRow?.({
      id: `meta:${definition.name}`,
      name: definition.name,
      group: 'Metadata Providers',
      status: definition.enabled ? 'checking' : 'disabled',
      detail: definition.enabled ? 'Checking…' : 'Disabled'
    })
  }
  return Promise.all(
    definitions.map(async (definition) => {
      const row: HealthRow = {
        id: `meta:${definition.name}`,
        name: definition.name,
        group: 'Metadata Providers',
        status: 'checking'
      }
      if (!definition.enabled) {
        const disabled = { ...row, status: 'disabled' as const, detail: 'Disabled' }
        onRow?.(disabled)
        return disabled
      }
      const provider = byName.get(definition.name)
      if (!provider) {
        const missing = { ...row, status: 'failing' as const, detail: 'Provider unavailable' }
        onRow?.(missing)
        return missing
      }
      try {
        const controller = new AbortController()
        try {
          await withTimeout(provider.healthcheck(controller.signal), 3000)
        } finally {
          controller.abort()
        }
        const available = { ...row, status: 'available' as const, detail: 'Available' }
        onRow?.(available)
        return available
      } catch (err) {
        const failing = { ...row, status: 'failing' as const, detail: String(err) }
        onRow?.(failing)
        return failing
      }
    })
  )
}

export async function assertToolHealth(
  tools: ToolResolver = automaticToolResolver
): Promise<void> {
  const error = validateToolHealth(await healthcheckTools(tools))
  if (error) throw new Error(error)
}

export async function healthcheckTools(
  tools: ToolResolver,
  onRow?: HealthRowReporter,
  want = everyRow
): Promise<HealthRow[]> {
  const checks = BINARY_CHECKS.filter((binary) => want(`bin:${binary.id}`))
  for (const binary of checks) {
    onRow?.({
      id: `bin:${binary.id}`,
      name: binary.name,
      group: 'Tools',
      status: 'checking',
      detail: 'Checking…',
      installURL: binary.installURL,
      installInstructions: binary.instructions
    })
  }

  const rows: HealthRow[] = []
  for (const binary of checks) {
    const resolution = await tools.resolve(binary.id, { refresh: true })
    if (resolution.status === 'missing') {
      const row: HealthRow = {
        id: `bin:${binary.id}`,
        name: binary.name,
        group: 'Tools',
        status: 'missing',
        detail: resolution.configuredPath ? resolution.reason : 'Missing',
        installURL: binary.installURL,
        installInstructions: binary.instructions
      }
      onRow?.(row)
      rows.push(row)
      continue
    }

    try {
      const detected = await probeToolVersion(binary.id, resolution.path)
      const versionLabel = `${detected.product} ${detected.version}`
      if (
        binary.minimumVersion &&
        compareToolVersions(detected.version, binary.minimumVersion) < 0
      ) {
        const row: HealthRow = {
          id: `bin:${binary.id}`,
          name: binary.name,
          group: 'Tools',
          status: 'failing',
          detail: `${versionLabel} is unsupported; version ${binary.minimumVersion} or newer is required · ${resolution.path}`,
          installURL: binary.installURL,
          installInstructions: binary.instructions
        }
        onRow?.(row)
        rows.push(row)
        continue
      }
      const row: HealthRow = {
        id: `bin:${binary.id}`,
        name: binary.name,
        group: 'Tools',
        status: 'available',
        detail: `${versionLabel} · ${resolution.path}`,
        installURL: binary.installURL,
        installInstructions: binary.instructions
      }
      onRow?.(row)
      rows.push(row)
    } catch (err) {
      const row: HealthRow = {
        id: `bin:${binary.id}`,
        name: binary.name,
        group: 'Tools',
        status: 'failing',
        detail: `${err instanceof Error ? err.message : String(err)} · ${resolution.path}`,
        installURL: binary.installURL,
        installInstructions: binary.instructions
      }
      onRow?.(row)
      rows.push(row)
    }
  }
  return rows
}

async function healthcheckSeed(
  cfg: Config,
  onRow?: HealthRowReporter,
  want = everyRow
): Promise<HealthRow[]> {
  return Promise.all([
    ...(want('seedbox') ? [healthcheckSeedbox(cfg, onRow)] : []),
    ...(want('torrentClient') ? [healthcheckTorrentClient(cfg, onRow)] : [])
  ])
}

async function healthcheckSeedbox(cfg: Config, onRow?: HealthRowReporter): Promise<HealthRow> {
  const seedbox: HealthRow = {
    id: 'seedbox',
    name: 'Seedbox',
    group: 'Seeding',
    status: cfg.transfer.enabled ? 'checking' : 'disabled',
    detail: cfg.transfer.enabled ? 'Checking…' : 'Disabled (local seeding)'
  }
  onRow?.({ ...seedbox })
  if (cfg.transfer.enabled) {
    const res = await testSeedboxConnection(cfg.transfer)
    if (res.ok) {
      seedbox.status = 'available'
      seedbox.detail = res.detail
    } else {
      seedbox.status = 'failing'
      seedbox.detail = res.error
    }
  }
  onRow?.(seedbox)
  return seedbox
}

async function healthcheckTorrentClient(cfg: Config, onRow?: HealthRowReporter): Promise<HealthRow> {
  const torrentClient: HealthRow = {
    id: 'torrentClient',
    name: 'Torrent Client',
    group: 'Seeding',
    status: cfg.torrentClient.enabled ? 'checking' : 'disabled',
    detail: cfg.torrentClient.enabled ? 'Checking…' : 'Disabled'
  }
  onRow?.({ ...torrentClient })
  if (cfg.torrentClient.enabled) {
    const res = await testQBittorrentConnection(cfg.torrentClient)
    if (res.ok) {
      torrentClient.status = 'available'
      torrentClient.detail = res.version ? `qBittorrent ${res.version}` : 'Available'
    } else {
      torrentClient.status = 'failing'
      torrentClient.detail = res.error
    }
  }
  onRow?.(torrentClient)
  return torrentClient
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), ms)
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (err) => {
        clearTimeout(timer)
        reject(err)
      }
    )
  })
}
