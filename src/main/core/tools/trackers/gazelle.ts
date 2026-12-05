import packageJSON from '../../../../../package.json'
import {
  diagnosticError,
  jsonEnvelopeFields,
  logDiagnostic,
  responseKind
} from '@main/core/diagnosticLog'
import {
  isHTTPSURL,
  isTrackerHost,
  normalizeTrackerHost,
  trackerHTTPSURL
} from '@shared/config/network'
import {
  extractHtmlErrorMessage,
  extractSiteUploadError,
  parseMostRecentTorrentAndGroupIdFromGroupPage,
  parseTorrentIdFromFilledRequestPage,
  parseUploadFormPrefill
} from './html'
import type {
  BrowseParams,
  GazelleClientOptions,
  GazelleEnvelope,
  GazelleIndexResponse,
  LogcheckerInput,
  LogcheckerResult,
  TrackerRateLimits,
  TrackerUploadData,
  TrackerUploadFiles,
  TrackerUploadResult
} from './types'
import { asArray, asRecord, compileArtists, decodeHtml } from './json'

const MAX_ATTEMPTS = 5
const RETRY_WAIT_MS = 1000

export const GAZELLE_USER_AGENT = `gravlax/${packageJSON.version}`

export class TrackerLoginError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'TrackerLoginError'
  }
}

export class TrackerRequestError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'TrackerRequestError'
  }
}

export class RetryableError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'RetryableError'
  }
}

export interface HttpResult {
  text: string
  url: string
  status: number
  headers: Headers
}

export interface RequestOnceOptions {
  query?: Record<string, string>
  body?: FormData | URLSearchParams
  preferApiKey: boolean
  timeoutMs: number
  signal?: AbortSignal
}

export interface RequestTrace {
  attempt: number
  maxAttempts: number
  requestStarted: number
}

export interface ExecutedHttpResponse {
  response: Response
  text: string
  kind: string
  serverError: boolean
}

export function torrentGroupUrl(siteUrl: string, groupId: number): string {
  return `${siteUrl.replace(/\/+$/, '')}/torrents.php?id=${groupId}`
}

export function parseTorrentGroupIdFromUrl(url: string): number | null {
  try {
    const parsed = new URL(url)
    const id = parsed.searchParams.get('id')
    if (!id) return null
    const n = Number(id)
    return Number.isFinite(n) ? n : null
  } catch {
    return null
  }
}

export function usesApiKeyAuth(apiKey: string, preferApiKey: boolean): boolean {
  return preferApiKey && apiKey !== ''
}

export function encodeSessionCookie(value: string): string {
  const trimmed = value.trim()
  let decoded = trimmed
  if (/%[0-9A-Fa-f]{2}/.test(trimmed)) {
    try {
      decoded = decodeURIComponent(trimmed)
    } catch {
      decoded = trimmed
    }
  }
  return encodeURIComponent(decoded)
}

export function authHeaders(options: {
  apiKey: string
  sessionCookie: string
  preferApiKey: boolean
  userAgent: string
}): Record<string, string> {
  const headers: Record<string, string> = {
    Connection: 'keep-alive',
    'Cache-Control': 'max-age=0',
    'User-Agent': options.userAgent
  }
  if (usesApiKeyAuth(options.apiKey, options.preferApiKey)) {
    headers.Authorization = options.apiKey
  } else if (options.sessionCookie !== '') {
    headers.Cookie = `session=${encodeSessionCookie(options.sessionCookie)}`
  }
  return headers
}

/** How long to stop sending after a tracker says we sent too much. */
export const RATE_LIMIT_COOLDOWN_MS = 60_000
/** The tracker receives a request a little after we send it, so its windows end later than ours. */
export const WINDOW_MARGIN_MS = 1000

export function siteBudgetKey(siteUrl: string): string {
  try {
    const host = new URL(siteUrl).hostname.toLowerCase().replace(/\.+$/, '')
    const labels = host.split('.').filter(Boolean)
    return labels.length >= 2 ? labels.slice(-2).join('.') : host
  } catch {
    return siteUrl
  }
}

/**
 * One budget per tracker domain. Trackers count requests per user, so API key
 * and session cookie requests across hosts of the same domain draw from the same budget.
 */
export class SiteRateLimiter {
  private sent: number[] = []
  private blockedUntil = 0

  constructor(private readonly limits: TrackerRateLimits) {}

  assertNotBlocked(now = Date.now()): void {
    if (now < this.blockedUntil) {
      const seconds = Math.ceil((this.blockedUntil - now) / 1000)
      throw new TrackerRequestError(`Rate limited by the tracker. Try again in ${seconds} s.`)
    }
  }

  async acquire(auth: 'apiKey' | 'session', signal?: AbortSignal): Promise<void> {
    const windowMs = this.limits.windowMs + WINDOW_MARGIN_MS
    const maxRequests = this.limits.maxRequests[auth]
    for (;;) {
      if (signal?.aborted) throw abortReason(signal)
      const now = Date.now()
      this.assertNotBlocked(now)
      this.sent = this.sent.filter((t) => now - t < windowMs)
      if (this.sent.length < maxRequests) {
        this.sent.push(now)
        return
      }
      const waitMs = windowMs - (now - this.sent[this.sent.length - maxRequests]!)
      await sleep(waitMs, signal)
    }
  }

  block(ms: number): void {
    this.blockedUntil = Math.max(this.blockedUntil, Date.now() + ms)
  }
}

interface Account {
  authkey: string
  passkey: string
}

const rateLimitersBySite = new Map<string, SiteRateLimiter>()
/** Saves an index call for every new client built from the same credentials. */
const accountsByCredentials = new Map<string, Account>()
const resetHooks: Array<() => void> = []

export function onResetTrackerClients(hook: () => void): void {
  resetHooks.push(hook)
}

export function resetTrackerClients(): void {
  rateLimitersBySite.clear()
  accountsByCredentials.clear()
  for (const hook of resetHooks) hook()
}

function assertHTTPSURL(url: string, label: string): void {
  if (url !== '' && !isHTTPSURL(url)) {
    throw new TrackerRequestError(`Tracker ${label} must use HTTPS`)
  }
}

export class GazelleClient {
  readonly siteUrl: string
  readonly announceUrl: string
  readonly releaseTypes: Record<string, number>
  protected readonly apiKey: string
  protected readonly sessionCookie: string
  private readonly timeoutMs: number
  private readonly userAgent: string
  protected readonly trackerId: string
  protected readonly beforeRequest?: () => void
  protected readonly rateLimiter: SiteRateLimiter

  constructor(options: GazelleClientOptions) {
    const siteHost = normalizeTrackerHost(options.siteUrl)
    const announceHost = normalizeTrackerHost(options.announceUrl)
    if (options.siteUrl.trim() !== '' && !isTrackerHost(siteHost)) {
      throw new TrackerRequestError('Tracker site host is invalid')
    }
    if (options.announceUrl.trim() !== '' && !isTrackerHost(announceHost)) {
      throw new TrackerRequestError('Tracker announce host is invalid')
    }
    this.siteUrl = trackerHTTPSURL(siteHost)
    this.announceUrl = trackerHTTPSURL(announceHost)
    assertHTTPSURL(this.siteUrl, 'site URL')
    assertHTTPSURL(this.announceUrl, 'announce URL')
    this.apiKey = options.apiKey
    this.sessionCookie = options.sessionCookie
    this.releaseTypes = options.releaseTypes
    this.timeoutMs = options.timeoutMs ?? 10_000
    this.userAgent = options.userAgent ?? GAZELLE_USER_AGENT
    this.trackerId = options.trackerId ?? 'unknown'
    this.beforeRequest = options.beforeRequest
    const budgetKey = siteBudgetKey(this.siteUrl)
    let rateLimiter = rateLimitersBySite.get(budgetKey)
    if (!rateLimiter) {
      rateLimiter = new SiteRateLimiter(options.rateLimits)
      rateLimitersBySite.set(budgetKey, rateLimiter)
    }
    this.rateLimiter = rateLimiter
  }

  private get accountKey(): string {
    return JSON.stringify([this.siteUrl, this.apiKey, this.sessionCookie])
  }

  private get account(): Account | undefined {
    return accountsByCredentials.get(this.accountKey)
  }

  get announce(): string {
    const passkey = this.account?.passkey
    if (!passkey) {
      throw new TrackerRequestError('not authenticated: passkey unavailable')
    }
    return `${this.announceUrl}/${passkey}/announce`
  }

  requestUrl(id: number): string {
    return `${this.siteUrl}/requests.php?action=view&id=${id}`
  }

  torrentUrl(torrentId: number): string {
    return `${this.siteUrl}/torrents.php?torrentid=${torrentId}`
  }

  groupUrl(groupId: number): string {
    return torrentGroupUrl(this.siteUrl, groupId)
  }

  async authenticate(signal?: AbortSignal): Promise<GazelleIndexResponse> {
    const acctinfo = await this.index(true, signal)
    this.saveAccount(acctinfo)
    return acctinfo
  }

  /** Check one authentication path without falling back to the other. */
  async checkAuthentication(mode: 'api' | 'session', signal?: AbortSignal): Promise<void> {
    if (mode === 'api' && !this.apiKey) throw new TrackerRequestError('Missing API key')
    if (mode === 'session' && !this.sessionCookie) {
      throw new TrackerRequestError('Missing session cookie')
    }
    const acctinfo = await this.index(mode === 'api', signal, 1, 30_000)
    // Keep the account authenticate() would have fetched, so uploads skip that call.
    if (mode === 'api' || !this.apiKey) this.saveAccount(acctinfo)
  }

  async ensureAuthenticated(signal?: AbortSignal): Promise<void> {
    if (!this.account) await this.authenticate(signal)
  }

  private saveAccount(acctinfo: GazelleIndexResponse): void {
    accountsByCredentials.set(this.accountKey, {
      authkey: acctinfo.authkey,
      passkey: acctinfo.passkey
    })
  }

  async apiCall<T = unknown>(
    action: string,
    params: BrowseParams = {},
    signal?: AbortSignal
  ): Promise<T> {
    const query: Record<string, string> = { action }
    for (const [key, value] of Object.entries(params)) {
      if (value === undefined || value === '') continue
      query[key] = String(value)
    }

    const resp = await this.request('GET', `${this.siteUrl}/ajax.php`, {
      query,
      preferApiKey: true,
      timeoutMs: Math.min(this.timeoutMs, 5000),
      signal,
      skipAuth: action === 'index'
    })

    return parseEnvelope<T>(resp.text)
  }

  private async index(
    preferApiKey: boolean,
    signal?: AbortSignal,
    maxAttempts?: number,
    timeoutMs = Math.min(this.timeoutMs, 10_000)
  ): Promise<GazelleIndexResponse> {
    const resp = await this.request('GET', `${this.siteUrl}/ajax.php`, {
      query: { action: 'index' },
      preferApiKey,
      timeoutMs,
      signal,
      skipAuth: true,
      maxAttempts
    })
    return parseEnvelope<GazelleIndexResponse>(resp.text)
  }

  async browse(params: BrowseParams, signal?: AbortSignal): Promise<unknown> {
    return this.apiCall('browse', params, signal)
  }

  async torrentGroup(groupId: number, signal?: AbortSignal): Promise<unknown> {
    return this.apiCall('torrentgroup', { id: groupId }, signal)
  }

  async checkLog(input: LogcheckerInput, signal?: AbortSignal): Promise<LogcheckerResult> {
    const form = new FormData()
    if (input.log) {
      const filename = input.log.filename?.trim() || 'log.log'
      const blob =
        input.log.data instanceof Blob
          ? input.log.data
          : new Blob([input.log.data], { type: 'text/plain' })
      form.append('log', blob, filename)
    } else if (input.pastelog !== undefined && input.pastelog !== '') {
      form.append('pastelog', input.pastelog)
    } else {
      throw new TrackerRequestError('logchecker requires pastelog or log file')
    }

    const resp = await this.request('POST', `${this.siteUrl}/ajax.php`, {
      query: { action: 'logchecker' },
      body: form,
      preferApiKey: true,
      timeoutMs: this.timeoutMs,
      signal
    })

    const result = parseEnvelope<Record<string, unknown>>(resp.text)
    const issues = Array.isArray(result.issues)
      ? result.issues.map((issue) => String(issue))
      : []
    const score = Number(result.score)
    if (!Number.isFinite(score)) {
      throw new TrackerRequestError('logchecker response missing score')
    }

    return {
      score,
      issues,
      ripper: typeof result.ripper === 'string' ? result.ripper : undefined,
      ripperVersion: typeof result.ripperVersion === 'string' ? result.ripperVersion : undefined,
      language: typeof result.language === 'string' ? result.language : undefined,
      checksum: typeof result.checksum === 'string' ? result.checksum : undefined
    }
  }

  async previewBbcode(source: string, signal?: AbortSignal): Promise<string> {
    if (source === '') return ''

    const body = new URLSearchParams()
    body.set('body', source)
    const resp = await this.request('POST', `${this.siteUrl}/ajax.php`, {
      query: { action: 'preview' },
      body,
      preferApiKey: true,
      timeoutMs: this.timeoutMs,
      signal,
      // The preview action accepts either the API key or session cookie as-is.
      // It does not need the authkey and passkey returned by the index action.
      skipAuth: true
    })

    return parsePreviewResponse(resp.text)
  }

  async torrentGroupIdFromTorrentId(torrentId: number, signal?: AbortSignal): Promise<number | null> {
    const resp = await this.request('GET', `${this.siteUrl}/torrents.php`, {
      query: { torrentid: String(torrentId) },
      preferApiKey: false,
      timeoutMs: Math.min(this.timeoutMs, 5000),
      signal
    })
    return parseTorrentGroupIdFromUrl(resp.url)
  }

  async upload(
    data: TrackerUploadData,
    files: TrackerUploadFiles,
    signal?: AbortSignal
  ): Promise<TrackerUploadResult> {
    if (this.apiKey) {
      return this.apiKeyUpload(data, files, signal)
    }
    return this.sitePageUpload(data, files, signal)
  }

  async apiKeyUpload(
    data: TrackerUploadData,
    files: TrackerUploadFiles,
    signal?: AbortSignal
  ): Promise<TrackerUploadResult> {
    await this.ensureAuthenticated(signal)
    const payload = cloneUploadData(data)
    payload.auth = this.account?.authkey ?? ''

    const resp = await this.request('POST', `${this.siteUrl}/ajax.php`, {
      query: { action: 'upload' },
      body: composeUploadFormData(files, payload),
      preferApiKey: true,
      timeoutMs: Math.max(this.timeoutMs, 30_000),
      signal
    })

    let envelope: GazelleEnvelope<Record<string, unknown>>
    try {
      envelope = JSON.parse(resp.text) as GazelleEnvelope<Record<string, unknown>>
    } catch {
      throw new TrackerRequestError(resp.text || 'invalid JSON response')
    }
    if (envelope.status !== 'success') {
      throw new TrackerRequestError(String(envelope.error ?? resp.text))
    }

    const body = envelope.response ?? {}
    const requestId =
      (typeof body.requestid === 'number' ? body.requestid : undefined) ??
      (asRecord(body.fillRequest).requestId as number | undefined)
    let filledRequestUrl: string | undefined
    if (typeof requestId === 'number') {
      if (requestId === -1) {
        throw new TrackerRequestError('Request fill failed')
      }
      filledRequestUrl = this.requestUrl(requestId)
    }

    const torrentId =
      (typeof body.torrentid === 'number' ? body.torrentid : undefined) ??
      (typeof body.torrentId === 'number' ? body.torrentId : undefined) ??
      0
    const groupId =
      (typeof body.groupid === 'number' ? body.groupid : undefined) ??
      (typeof body.groupId === 'number' ? body.groupId : undefined) ??
      0

    if (!torrentId || !groupId) {
      throw new TrackerRequestError(`API upload failed, response: ${resp.text}`)
    }

    return { torrentId, groupId, filledRequestUrl }
  }

  async sitePageUpload(
    data: TrackerUploadData,
    files: TrackerUploadFiles,
    signal?: AbortSignal
  ): Promise<TrackerUploadResult> {
    if (!this.sessionCookie) {
      throw new TrackerRequestError('session cookie required for site page upload')
    }
    await this.ensureAuthenticated(signal)
    const payload = cloneUploadData(data)
    payload.auth = this.account?.authkey ?? ''

    const groupIdValue = payload.groupid
    const groupId =
      typeof groupIdValue === 'number'
        ? groupIdValue
        : typeof groupIdValue === 'string'
          ? Number(groupIdValue)
          : undefined
    const url =
      groupId !== undefined && Number.isFinite(groupId)
        ? `${this.siteUrl}/upload.php?groupid=${groupId}`
        : `${this.siteUrl}/upload.php`

    const resp = await this.request('POST', url, {
      body: composeUploadFormData(files, payload),
      preferApiKey: false,
      timeoutMs: Math.max(this.timeoutMs, 30_000),
      signal
    })

    if (this.announce && resp.text.includes(this.announce)) {
      const error = extractSiteUploadError(resp.text)
      if (error) {
        throw new TrackerRequestError(`Site upload failed: ${error} (${resp.status})`)
      }
    }

    if (resp.url.includes('requests.php')) {
      try {
        const torrentId = this.parseTorrentIdFromFilledRequestPage(resp.text)
        const resolvedGroupId = (await this.torrentGroupIdFromTorrentId(torrentId, signal)) ?? 0
        return { torrentId, groupId: resolvedGroupId, filledRequestUrl: resp.url }
      } catch (err) {
        const message = extractHtmlErrorMessage(resp.text) ?? resp.text
        throw new TrackerRequestError(
          `Request fill failed: ${message}`,
          { cause: err instanceof Error ? err : undefined }
        )
      }
    }

    try {
      return this.parseMostRecentTorrentAndGroupIdFromGroupPage(resp.text)
    } catch (err) {
      throw new TrackerRequestError(
        `Site upload failed, response text: ${resp.text}`,
        { cause: err instanceof Error ? err : undefined }
      )
    }
  }

  parseMostRecentTorrentAndGroupIdFromGroupPage(text: string): TrackerUploadResult {
    return parseMostRecentTorrentAndGroupIdFromGroupPage(text)
  }

  parseTorrentIdFromFilledRequestPage(text: string): number {
    return parseTorrentIdFromFilledRequestPage(text)
  }

  async enrichUploadDataFromGroup(
    data: TrackerUploadData,
    groupId: number,
    signal?: AbortSignal
  ): Promise<void> {
    if (!this.sessionCookie) {
      throw new TrackerRequestError('session cookie required to scrape upload form')
    }
    const resp = await this.request('GET', `${this.siteUrl}/upload.php`, {
      query: { groupid: String(groupId) },
      preferApiKey: false,
      timeoutMs: Math.max(this.timeoutMs, 10_000),
      signal
    })
    const prefill = parseUploadFormPrefill(resp.text)
    Object.assign(data, prefill)
  }

  lossyReportType(source: string): string {
    return source === 'WEB' ? 'lossywebapproval' : 'lossyapproval'
  }

  async reportLossyMaster(
    torrentId: number,
    comment: string,
    source: string,
    signal?: AbortSignal
  ): Promise<void> {
    if (!this.sessionCookie) {
      throw new TrackerRequestError('session cookie required for lossy master reports')
    }
    await this.ensureAuthenticated(signal)

    const body = new URLSearchParams()
    body.set('auth', this.account?.authkey ?? '')
    body.set('torrentid', String(torrentId))
    body.set('categoryid', '1')
    body.set('type', this.lossyReportType(source))
    body.set('extra', comment)
    body.set('submit', 'True')

    const resp = await this.request('POST', `${this.siteUrl}/reportsv2.php`, {
      query: { action: 'takereport' },
      body,
      preferApiKey: false,
      timeoutMs: this.timeoutMs,
      signal
    })

    if (!resp.url.includes('torrents.php')) {
      throw new TrackerRequestError(
        `Failed to report torrent for lossy master: unexpected redirect to ${resp.url} (status ${resp.status})`
      )
    }
  }

  protected async request(
    method: string,
    url: string,
    options: {
      query?: Record<string, string>
      body?: FormData | URLSearchParams
      preferApiKey: boolean
      timeoutMs: number
      signal?: AbortSignal
      skipAuth?: boolean
      maxAttempts?: number
    }
  ): Promise<HttpResult> {
    this.beforeRequest?.()
    if (!options.skipAuth) {
      await this.ensureAuthenticated(options.signal)
    }

    const requestStarted = Date.now()
    const maxAttempts = options.maxAttempts ?? MAX_ATTEMPTS
    let lastError: Error | undefined
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      try {
        return await this.requestOnce(method, url, options, {
          attempt: attempt + 1,
          maxAttempts,
          requestStarted
        })
      } catch (err) {
        if (!(err instanceof RetryableError)) throw err
        lastError = err
        if (attempt + 1 >= maxAttempts) break
        await sleep(RETRY_WAIT_MS)
      }
    }
    throw lastError ?? new TrackerRequestError('request failed after retries')
  }

  protected async requestOnce(
    method: string,
    url: string,
    options: RequestOnceOptions,
    trace: RequestTrace
  ): Promise<HttpResult> {
    const usesApiKey = usesApiKeyAuth(this.apiKey, options.preferApiKey)
    const parsed = this.buildRequestUrl(url, options.query)
    await this.rateLimiter.acquire(usesApiKey ? 'apiKey' : 'session', options.signal)
    this.beforeRequest?.()
    const httpResult = await this.executeHttp(method, parsed, options, trace)
    return this.handleHttpResponse(httpResult)
  }

  protected buildRequestUrl(url: string, query?: Record<string, string>): URL {
    const parsed = new URL(url)
    for (const [key, value] of Object.entries(query ?? {})) {
      if (value) parsed.searchParams.set(key, value)
    }
    return parsed
  }

  protected extraDiagnosticFields(
    _kind: string,
    _text: string
  ): Record<string, string | number | boolean | null | undefined> {
    return {}
  }

  protected handleHttpResponse(httpResult: ExecutedHttpResponse, extraCooldownMs = 0): HttpResult {
    const { response, text, kind, serverError } = httpResult
    if (response.status === 401 || kind === 'login-page') {
      throw new TrackerLoginError(extractErrorMessage(text) || 'authentication failed')
    }
    if (kind === 'security-page') {
      throw new TrackerRequestError('blocked by security page')
    }

    // Never retry a rate limit: every extra request extends it.
    if (response.status === 429 || /rate limit/i.test(extractErrorMessage(text))) {
      this.throwRateLimited(response.headers, extraCooldownMs)
    }

    if (serverError) {
      throw new RetryableError(`server error ${response.status}`)
    }

    if (response.status < 200 || response.status >= 300) {
      throw new TrackerRequestError(
        extractErrorMessage(text) || `request failed with status ${response.status}`
      )
    }

    return {
      text,
      url: response.url,
      status: response.status,
      headers: response.headers
    }
  }

  protected async executeHttp(
    method: string,
    parsed: URL,
    options: {
      body?: FormData | URLSearchParams
      preferApiKey: boolean
      timeoutMs: number
      signal?: AbortSignal
    },
    trace: RequestTrace
  ): Promise<ExecutedHttpResponse> {
    const usesApiKey = usesApiKeyAuth(this.apiKey, options.preferApiKey)
    const endpoint = trackerEndpoint(parsed)
    const headers = authHeaders({
      apiKey: this.apiKey,
      sessionCookie: this.sessionCookie,
      preferApiKey: options.preferApiKey,
      userAgent: this.userAgent
    })

    const timeout =
      options.timeoutMs > 0 ? AbortSignal.timeout(options.timeoutMs) : undefined
    const signals = [options.signal, timeout].filter(Boolean) as AbortSignal[]
    const signal = signals.length > 1 ? AbortSignal.any(signals) : signals[0]

    let response: Response
    this.beforeRequest?.()
    try {
      response = await fetch(parsed.toString(), {
        method,
        headers,
        body: options.body,
        signal,
        redirect: 'follow'
      })
    } catch (err) {
      if (trace.attempt === trace.maxAttempts) {
        logDiagnostic('tracker_request', {
          tracker: this.trackerId,
          attempts: trace.attempt,
          method,
          endpoint,
          authMode: usesApiKey ? 'api' : 'session',
          result: 'error',
          elapsedMs: Date.now() - trace.requestStarted,
          ...diagnosticError(err)
        })
      }
      throw new RetryableError('network request failed', {
        cause: err instanceof Error ? err : undefined
      })
    }

    const text = await response.text()
    const contentType = response.headers.get('content-type') ?? ''
    const kind = responseKind(contentType, text)
    const serverError = [500, 502, 503, 504].includes(response.status)
    if (!serverError || trace.attempt === trace.maxAttempts) {
      logDiagnostic('tracker_request', {
        tracker: this.trackerId,
        attempts: trace.attempt,
        method,
        endpoint,
        authMode: usesApiKey ? 'api' : 'session',
        result: 'response',
        status: response.status,
        redirected: Boolean(response.redirected) || response.url !== parsed.toString(),
        responseKind: kind,
        elapsedMs: Date.now() - trace.requestStarted,
        ...jsonEnvelopeFields(kind, text),
        ...this.extraDiagnosticFields(kind, text)
      })
    }

    return { response, text, kind, serverError }
  }

  protected throwRateLimited(headers: Headers, extraCooldownMs = 0): never {
    const retryAfterHeader = headers.get('Retry-After')
    const retryAfterSec = retryAfterHeader?.trim() ? Number(retryAfterHeader) : NaN
    const retryAfterMs = Number.isFinite(retryAfterSec) && retryAfterSec > 0 ? retryAfterSec * 1000 : 0
    const cooldownMs =
      retryAfterMs > 0 || extraCooldownMs > 0
        ? Math.max(retryAfterMs, extraCooldownMs)
        : RATE_LIMIT_COOLDOWN_MS
    this.rateLimiter.block(cooldownMs)
    throw new TrackerRequestError(
      `Rate limited by the tracker. Try again in ${Math.ceil(cooldownMs / 1000)} s.`
    )
  }
}

function trackerEndpoint(url: URL): string {
  const file = url.pathname.split('/').filter(Boolean).at(-1) ?? 'root'
  const action = url.searchParams.get('action')
  const safeFile = file.replace(/[^a-z0-9._-]/gi, '_').slice(0, 80)
  const safeAction = action?.replace(/[^a-z0-9._-]/gi, '_').slice(0, 80)
  return safeAction ? `${safeFile}:${safeAction}` : safeFile
}

function parseEnvelope<T>(text: string): T {
  let envelope: GazelleEnvelope<T>
  try {
    envelope = JSON.parse(text) as GazelleEnvelope<T>
  } catch {
    throw new TrackerRequestError('invalid JSON response')
  }
  if (envelope.status !== 'success') {
    const message = String(envelope.error ?? 'request failed')
    if (isAuthFailureMessage(message)) throw new TrackerLoginError(message)
    throw new TrackerRequestError(message)
  }
  return envelope.response as T
}

function parsePreviewResponse(text: string): string {
  const trimmed = text.trim()
  if (!trimmed) throw new TrackerRequestError('preview response was empty')

  // Both trackers label successful preview HTML as JSON. Only treat the body
  // as an envelope when it really parses as one; ordinary descriptions may
  // begin with a brace.
  if (trimmed.startsWith('{')) {
    let envelope: GazelleEnvelope<unknown> | undefined
    try {
      envelope = JSON.parse(trimmed) as GazelleEnvelope<unknown>
    } catch {
      /* rendered text, not an envelope */
    }
    if (envelope?.status === 'failure') {
      const message = String(envelope.error ?? 'preview request failed')
      if (isAuthFailureMessage(message)) throw new TrackerLoginError(message)
      throw new TrackerRequestError(message)
    }
    if (envelope?.status === 'success' && typeof envelope.response === 'string') {
      return envelope.response
    }
  }

  return text
}

export function extractErrorMessage(text: string): string {
  try {
    const parsed = JSON.parse(text) as { error?: unknown }
    if (typeof parsed.error === 'string' && parsed.error.trim()) return parsed.error.trim()
  } catch {
    /* ignore */
  }
  return ''
}

export function isAuthFailureMessage(message: string): boolean {
  return /login|auth|session|cookie|unauthor|invalid(?: api)? key|credentials/i.test(message)
}

export function abortReason(signal: AbortSignal): Error {
  return signal.reason instanceof Error
    ? signal.reason
    : new DOMException('The operation was aborted', 'AbortError')
}

export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (!signal) return new Promise((resolve) => setTimeout(resolve, ms))
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(abortReason(signal))
      return
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = (): void => {
      clearTimeout(timer)
      reject(abortReason(signal))
    }
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

function cloneUploadData(data: TrackerUploadData): TrackerUploadData {
  const out: TrackerUploadData = {}
  for (const [key, value] of Object.entries(data)) {
    out[key] = Array.isArray(value) ? [...value] : value
  }
  return out
}

export function composeUploadFormData(files: TrackerUploadFiles, data: TrackerUploadData): FormData {
  const form = new FormData()
  const torrentBlob =
    files.torrentData instanceof Blob
      ? files.torrentData
      : new Blob([files.torrentData], { type: 'application/octet-stream' })
  form.append('file_input', torrentBlob, 'meowmeow.torrent')

  for (const log of files.logFiles ?? []) {
    const logBlob =
      log.data instanceof Blob ? log.data : new Blob([log.data], { type: 'application/octet-stream' })
    form.append('logfiles[]', logBlob, log.filename)
  }

  for (const [key, value] of Object.entries(data)) {
    if (Array.isArray(value)) {
      for (const item of value) addFormField(form, key, item)
    } else {
      addFormField(form, key, value)
    }
  }
  return form
}

function addFormField(form: FormData, key: string, value: string | number | boolean): void {
  if (value === true) {
    form.append(key, 'on')
    return
  }
  if (value === false || value === null || value === undefined) return
  form.append(key, String(value))
}
