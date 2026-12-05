import { logDiagnostic } from '@main/core/diagnosticLog'
import type { TrackerConfig } from '@shared/types/config'
import { ORPHEUS_RELEASE_TYPES } from '@shared/upload/releaseTypes'
import { createGazelleTracker } from './factory'
import {
  GazelleClient,
  RetryableError,
  TrackerLoginError,
  TrackerRequestError,
  WINDOW_MARGIN_MS,
  abortReason,
  extractErrorMessage,
  isAuthFailureMessage,
  onResetTrackerClients,
  siteBudgetKey,
  sleep,
  usesApiKeyAuth,
  type ExecutedHttpResponse,
  type HttpResult,
  type RequestOnceOptions,
  type RequestTrace
} from './gazelle'
import { parseMostRecentTorrentAndGroupIdFromOpsGroupPage } from './html'
import { asRecord } from './json'
import type {
  GazelleClientOptions,
  GazelleEnvelope,
  TrackerRateLimits,
  TrackerUploadResult
} from './types'

export { ORPHEUS_RELEASE_TYPES }

export const ORPHEUS_RATE_LIMITS: TrackerRateLimits = {
  windowMs: 10_000,
  maxRequests: { session: 5, apiKey: 5 }
}

const CATALOG_TTL_MS = 60 * 60 * 1000
const DEFAULT_WINDOW_MS = 60_000
const DEFAULT_ENDPOINT_COST = 500

interface EndpointCatalogEntry {
  endpoint: string
  cost: number
  needToken: boolean
}

interface BudgetInfo {
  balance: number
  ttl: number
  total?: number
  overshoot?: number
}

/**
 * Orpheus API credit-budget state shared across hosts of the same domain.
 */
class OrpheusCreditBudget {
  private budgetMode: 'pending' | 'credit' | 'window' = 'pending'
  private catalog = new Map<string, EndpointCatalogEntry>()
  private catalogExpiresAt = 0
  private balance: number | null = null
  private windowBudget: number | null = null
  private resetAt = 0
  private chain: Promise<void> = Promise.resolve()

  usesCreditBudget(): boolean {
    return this.budgetMode !== 'window'
  }

  isCreditMode(): boolean {
    return this.budgetMode === 'credit'
  }

  needsCatalogRefresh(now = Date.now()): boolean {
    return (
      this.budgetMode === 'pending' ||
      (this.budgetMode === 'credit' && now >= this.catalogExpiresAt)
    )
  }

  lookupAction(action: string): EndpointCatalogEntry | undefined {
    return this.catalog.get(action.trim().toLowerCase())
  }

  setCatalog(entries: Map<string, EndpointCatalogEntry>, now = Date.now()): void {
    this.catalog = entries
    this.budgetMode = 'credit'
    this.catalogExpiresAt = now + CATALOG_TTL_MS
  }

  disableCreditBudget(): void {
    this.budgetMode = 'window'
  }

  async withTurn<T>(signal: AbortSignal | undefined, fn: () => Promise<T>): Promise<T> {
    if (signal?.aborted) throw abortReason(signal)
    const previous = this.chain
    let release!: () => void
    this.chain = new Promise<void>((resolve) => {
      release = resolve
    })
    try {
      await waitForPromise(previous, signal)
    } catch (err) {
      void previous.finally(release)
      throw err
    }
    try {
      return await fn()
    } finally {
      release()
    }
  }

  async waitForCredits(
    cost: number,
    assertNotBlocked: (now: number) => void,
    signal?: AbortSignal,
    onWait?: (waitMs: number, balance: number) => void
  ): Promise<void> {
    for (;;) {
      if (signal?.aborted) throw abortReason(signal)
      const now = Date.now()
      assertNotBlocked(now)
      if (this.resetAt > 0 && now >= this.resetAt) {
        this.balance = null
        this.resetAt = 0
      }
      if (this.balance === null || this.balance >= cost) return
      const waitMs = Math.max(1, this.resetAt - now)
      onWait?.(waitMs, this.balance)
      await sleep(waitMs, signal)
    }
  }

  recordInfo(info: BudgetInfo, actionCost?: number, now = Date.now()): void {
    this.balance = info.balance
    this.resetAt = now + Math.max(1, Math.ceil(info.ttl)) * 1000 + WINDOW_MARGIN_MS
    if (info.total === 1 && actionCost !== undefined && info.balance >= 0) {
      this.windowBudget = info.balance + actionCost
    }
  }

  spendEstimated(cost: number, now = Date.now()): void {
    if (this.resetAt > 0 && now >= this.resetAt) {
      this.balance = null
      this.resetAt = 0
    }
    if (this.balance !== null) {
      this.balance -= cost
    } else if (this.windowBudget !== null) {
      this.balance = this.windowBudget - cost
      this.resetAt = now + DEFAULT_WINDOW_MS + WINDOW_MARGIN_MS
    }
  }
}

const budgetsByDomain = new Map<string, OrpheusCreditBudget>()
onResetTrackerClients(() => budgetsByDomain.clear())

export class OrpheusClient extends GazelleClient {
  private readonly budget: OrpheusCreditBudget

  constructor(options: GazelleClientOptions) {
    super(options)
    const key = siteBudgetKey(this.siteUrl)
    let budget = budgetsByDomain.get(key)
    if (!budget) {
      budget = new OrpheusCreditBudget()
      budgetsByDomain.set(key, budget)
    }
    this.budget = budget
  }

  parseMostRecentTorrentAndGroupIdFromGroupPage(text: string): TrackerUploadResult {
    return parseMostRecentTorrentAndGroupIdFromOpsGroupPage(text)
  }

  lossyReportType(_source: string): string {
    return 'lossyapproval'
  }

  protected extraDiagnosticFields(
    kind: string,
    text: string
  ): Record<string, string | number | boolean | null | undefined> {
    if (kind !== 'json') return {}
    const info = parseBudgetInfo(text)
    if (!info) return {}
    return {
      budgetBalance: info.balance,
      budgetTtl: info.ttl,
      ...(info.overshoot !== undefined ? { budgetOvershoot: info.overshoot } : {})
    }
  }

  protected async requestOnce(
    method: string,
    url: string,
    options: RequestOnceOptions,
    trace: RequestTrace
  ): Promise<HttpResult> {
    const parsed = this.buildRequestUrl(url, options.query)
    const ajaxAction = parsed.pathname.endsWith('/ajax.php')
      ? (parsed.searchParams.get('action') ?? undefined)
      : undefined
    if (!ajaxAction || ajaxAction === 'endpoint' || !this.budget.usesCreditBudget()) {
      return super.requestOnce(method, url, options, trace)
    }

    return this.budget.withTurn(options.signal, async () => {
      if (this.budget.needsCatalogRefresh()) {
        await this.fetchEndpointCatalog(options, trace)
      }

      const usesApiKey = usesApiKeyAuth(this.apiKey, options.preferApiKey)
      const entry = this.budget.isCreditMode() ? this.budget.lookupAction(ajaxAction) : undefined
      if (entry) {
        if (entry.needToken && !usesApiKey) {
          throw new TrackerRequestError(`Endpoint "${ajaxAction}" requires an API key`)
        }
        await this.budget.waitForCredits(
          entry.cost,
          (now) => this.rateLimiter.assertNotBlocked(now),
          options.signal,
          (waitMs, balance) => {
            logDiagnostic('tracker_budget_wait', {
              tracker: this.trackerId,
              action: ajaxAction,
              cost: entry.cost,
              balance,
              waitMs
            })
          }
        )
      } else {
        await this.rateLimiter.acquire(usesApiKey ? 'apiKey' : 'session', options.signal)
      }

      this.beforeRequest?.()

      let httpResult: ExecutedHttpResponse
      try {
        httpResult = await this.executeHttp(method, parsed, options, trace)
      } catch (err) {
        if (entry && this.budget.isCreditMode() && err instanceof RetryableError) {
          this.budget.spendEstimated(entry.cost)
        }
        throw err
      }

      const budgetInfo = httpResult.kind === 'json' ? parseBudgetInfo(httpResult.text) : null
      if (budgetInfo) {
        this.budget.recordInfo(budgetInfo, entry?.cost)
      } else if (entry && this.budget.isCreditMode()) {
        this.budget.spendEstimated(entry.cost)
      }

      return this.handleHttpResponse(httpResult, infoCooldownMs(budgetInfo))
    })
  }

  private async fetchEndpointCatalog(
    options: Pick<RequestOnceOptions, 'preferApiKey' | 'timeoutMs' | 'signal'>,
    trace: RequestTrace
  ): Promise<void> {
    const isRefresh = this.budget.isCreditMode()
    const refreshCost = this.budget.lookupAction('endpoint')?.cost ?? DEFAULT_ENDPOINT_COST
    if (isRefresh) {
      await this.budget.waitForCredits(
        refreshCost,
        (now) => this.rateLimiter.assertNotBlocked(now),
        options.signal,
        (waitMs, balance) => {
          logDiagnostic('tracker_budget_wait', {
            tracker: this.trackerId,
            action: 'endpoint',
            cost: refreshCost,
            balance,
            waitMs
          })
        }
      )
    } else {
      this.rateLimiter.assertNotBlocked()
    }
    this.beforeRequest?.()

    const catalogUrl = new URL(`${this.siteUrl}/ajax.php`)
    catalogUrl.searchParams.set('action', 'endpoint')

    let httpResult: ExecutedHttpResponse
    try {
      httpResult = await this.executeHttp(
        'GET',
        catalogUrl,
        {
          preferApiKey: options.preferApiKey,
          timeoutMs: options.timeoutMs,
          signal: options.signal
        },
        { ...trace, requestStarted: Date.now() }
      )
    } catch (err) {
      if (isRefresh && err instanceof RetryableError) {
        this.budget.spendEstimated(refreshCost)
      }
      throw err
    }

    const { response, text, kind, serverError } = httpResult
    const budgetInfo = kind === 'json' ? parseBudgetInfo(text) : null

    if (response.status === 401 || kind === 'login-page') {
      throw new TrackerLoginError(extractErrorMessage(text) || 'authentication failed')
    }
    if (kind === 'security-page') {
      throw new TrackerRequestError('blocked by security page')
    }
    if (response.status === 429 || /rate limit/i.test(extractErrorMessage(text))) {
      if (budgetInfo) this.budget.recordInfo(budgetInfo, refreshCost)
      this.throwRateLimited(response.headers, infoCooldownMs(budgetInfo))
    }
    if (serverError) {
      if (budgetInfo) this.budget.recordInfo(budgetInfo, refreshCost)
      else if (isRefresh) this.budget.spendEstimated(refreshCost)
      throw new RetryableError(`server error ${response.status}`)
    }
    if (response.status < 200 || response.status >= 300) {
      if (budgetInfo) this.budget.recordInfo(budgetInfo, refreshCost)
      else if (isRefresh) this.budget.spendEstimated(refreshCost)
      throw new TrackerRequestError(
        extractErrorMessage(text) || `request failed with status ${response.status}`
      )
    }

    let envelope: GazelleEnvelope<unknown>
    try {
      envelope = JSON.parse(text) as GazelleEnvelope<unknown>
    } catch {
      throw new TrackerRequestError('invalid JSON response')
    }

    if (envelope.status === 'success') {
      const catalog = parseEndpointCatalog(envelope.response)
      if (!catalog) {
        if (budgetInfo) this.budget.recordInfo(budgetInfo, refreshCost)
        throw new TrackerRequestError('invalid endpoint catalog response')
      }
      this.budget.setCatalog(catalog)
      if (budgetInfo) {
        this.budget.recordInfo(budgetInfo, catalog.get('endpoint')?.cost ?? refreshCost)
      }
      return
    }

    const message = String(envelope.error ?? 'request failed')
    if (isAuthFailureMessage(message)) {
      throw new TrackerLoginError(message)
    }
    // Only a real non-auth JSON answer means this site has no credit budget.
    this.budget.disableCreditBudget()
  }
}

function parseBudgetInfo(text: string): BudgetInfo | null {
  try {
    const parsed = JSON.parse(text) as { info?: unknown }
    const info = asRecord(parsed?.info)
    const balance = info.balance
    const ttl = info.ttl
    if (typeof balance !== 'number' || !Number.isFinite(balance)) return null
    if (typeof ttl !== 'number' || !Number.isFinite(ttl)) return null
    const total = typeof info.total === 'number' && Number.isFinite(info.total) ? info.total : undefined
    const overshoot =
      typeof info.overshoot === 'number' && Number.isFinite(info.overshoot)
        ? info.overshoot
        : undefined
    return { balance, ttl, total, overshoot }
  } catch {
    return null
  }
}

function parseEndpointCatalog(raw: unknown): Map<string, EndpointCatalogEntry> | null {
  if (!Array.isArray(raw)) return null
  const map = new Map<string, EndpointCatalogEntry>()
  for (const item of raw) {
    const record = asRecord(item)
    const endpoint = typeof record.endpoint === 'string' ? record.endpoint.trim() : ''
    const cost = record.cost
    if (!endpoint || typeof cost !== 'number' || !Number.isFinite(cost) || cost < 0) continue
    const entry: EndpointCatalogEntry = {
      endpoint,
      cost,
      needToken: record.need_token === true
    }
    map.set(endpoint.toLowerCase(), entry)
    if (Array.isArray(record.alias)) {
      for (const aliasItem of record.alias) {
        if (typeof aliasItem !== 'string') continue
        const alias = aliasItem.trim().toLowerCase()
        if (alias) map.set(alias, entry)
      }
    }
  }
  return map.size > 0 ? map : null
}

function infoCooldownMs(info: BudgetInfo | null): number {
  return info && info.ttl > 0 ? Math.ceil(info.ttl) * 1000 + WINDOW_MARGIN_MS : 0
}

function waitForPromise(promise: Promise<void>, signal?: AbortSignal): Promise<void> {
  if (!signal) return promise
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(abortReason(signal))
      return
    }
    let done = false
    const onAbort = (): void => {
      if (done) return
      done = true
      reject(abortReason(signal))
    }
    signal.addEventListener('abort', onAbort, { once: true })
    promise.then(
      () => {
        if (done) return
        done = true
        signal.removeEventListener('abort', onAbort)
        resolve()
      },
      (err) => {
        if (done) return
        done = true
        signal.removeEventListener('abort', onAbort)
        reject(err)
      }
    )
  })
}

export function createOrpheusTracker(cfg: TrackerConfig, timeoutMs = 10_000, beforeRequest?: () => void) {
  const client = new OrpheusClient({
    trackerId: 'orpheus',
    siteUrl: cfg.siteUrl,
    announceUrl: cfg.announceUrl,
    apiKey: cfg.apiKey,
    sessionCookie: cfg.sessionCookie,
    releaseTypes: ORPHEUS_RELEASE_TYPES,
    rateLimits: ORPHEUS_RATE_LIMITS,
    timeoutMs,
    beforeRequest
  })

  return createGazelleTracker('orpheus', cfg, client)
}
