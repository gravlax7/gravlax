import { For, Show, createMemo, createSignal, onSettled } from 'solid-js'
import type { HealthResult, HealthRow, HealthStatus } from '@shared/types'
import { isEditableTarget } from '../keybinds'
import { copyText, isWeb, openExternal } from '../host'
import { Badge, Button, Callout, Card, EmptyState, Icon, Spinner, type BadgeTone, type IconName } from '../ui'

export function HealthcheckScreen(props: {
  result: HealthResult | null
  loading: boolean
  onRefresh: () => void
}) {
  const [reportCopied, setReportCopied] = createSignal(false)
  const [diagnosticError, setDiagnosticError] = createSignal('')
  const [logPath, setLogPath] = createSignal('')
  let copiedTimer: number | undefined

  // The last result that finished loading; a refresh in flight keeps the previous one.
  const settled = createMemo<HealthResult | null>((prev) =>
    props.result && !props.loading ? props.result : (prev ?? null)
  )
  const checkedAt = createMemo(() => (settled() ? new Date() : null))
  // Starts from the failed rows of each settled result; the user's toggles override it.
  const [expanded, setExpanded] = createSignal(
    () => new Set(settled()?.rows.filter(isFailedCheck).map((row) => row.id))
  )

  onSettled(() => {
    if (!props.result) props.onRefresh()
    const onKey = (event: KeyboardEvent): void => {
      if (event.key.toLowerCase() !== 'r') return
      if (event.metaKey || event.ctrlKey || event.altKey) return
      if (isEditableTarget(event.target)) return
      event.preventDefault()
      props.onRefresh()
    }
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      if (copiedTimer !== undefined) window.clearTimeout(copiedTimer)
    }
  })

  const copyReport = async (): Promise<void> => {
    try {
      // Not awaited first: Safari forgets the click once a fetch is awaited.
      await copyText(window.gravlax.diagnostics.report())
      setDiagnosticError('')
      setReportCopied(true)
      if (copiedTimer !== undefined) window.clearTimeout(copiedTimer)
      copiedTimer = window.setTimeout(() => setReportCopied(false), 2000)
    } catch (error) {
      setDiagnosticError(error instanceof Error ? error.message : 'Could not copy the report.')
    }
  }

  const revealLogs = async (): Promise<void> => {
    try {
      const path = await window.gravlax.diagnostics.logPath()
      if (isWeb()) setLogPath(path)
      else await window.gravlax.shell.revealPath(path)
      setDiagnosticError('')
    } catch (error) {
      setDiagnosticError(error instanceof Error ? error.message : 'Could not reveal the log file.')
    }
  }

  const groups = createMemo(() => {
    const rows = props.result?.rows ?? []
    const map = new Map<string, HealthRow[]>()
    for (const row of rows) {
      const key = row.group || 'Other'
      const list = map.get(key) ?? []
      list.push(row)
      map.set(key, list)
    }
    return [...map.entries()]
  })

  return (
    <div style={{ flex: 1, overflow: 'auto', padding: 'var(--space-4)' }}>
      <div class="content-frame">
        <div
          style={{
            display: 'flex',
            'justify-content': 'space-between',
            'align-items': 'flex-start',
            'margin-bottom': 'var(--space-5)',
            gap: '12px'
          }}
        >
          <div>
            <div style={{ 'font-weight': 700, 'font-size': 'var(--text-xl)' }}>Healthchecks</div>
            <div style={{ color: 'var(--fg-secondary)', 'margin-top': '4px' }}>
              {props.result?.overview ?? 'Checking dependencies…'}
            </div>
            <Show when={checkedAt()}>
              {(at) => (
                <div style={{ color: 'var(--fg-muted)', 'font-size': 'var(--text-sm)', 'margin-top': '6px' }}>
                  Last checked {at().toLocaleTimeString()}
                </div>
              )}
            </Show>
          </div>
          <div
            style={{
              display: 'flex',
              gap: '8px',
              'align-items': 'center',
              'flex-wrap': 'wrap',
              'justify-content': 'flex-end'
            }}
          >
            <Button variant="ghost" onClick={() => void copyReport()}>
              {reportCopied() ? 'Copied report' : 'Copy tracker report'}
            </Button>
            <Button variant="ghost" onClick={() => void revealLogs()}>
              <Icon name="folder" size={14} />
              {isWeb() ? 'Show logs' : 'Reveal logs'}
            </Button>
            <Button variant="secondary" loading={props.loading} onClick={() => props.onRefresh()}>
              <Show when={!props.loading}>
                <Icon name="refresh-cw" size={14} />
              </Show>
              Refresh
            </Button>
          </div>
        </div>

        <Show when={logPath()}>
          {(path) => (
            <Callout tone="info">
              <Icon name="info" size={16} />
              <div>
                <div class="mono">{path()}</div>
                <a href="/api/diagnostics/log" download="tracker-diagnostics.log">
                  Download log
                </a>
              </div>
            </Callout>
          )}
        </Show>

        <Show when={diagnosticError()}>
          <Callout tone="error">
            <Icon name="alert-triangle" size={16} />
            <div>{diagnosticError()}</div>
          </Callout>
        </Show>

        <Show
          when={props.result}
          fallback={
            <div style={{ display: 'flex', 'justify-content': 'center', padding: 'var(--space-8)' }}>
              <Spinner size="lg" />
            </div>
          }
        >
          <Show
            when={(props.result?.rows.length ?? 0) > 0}
            fallback={<EmptyState icon="activity" title="No health checks" description="Nothing to report." />}
          >
            <For each={groups()} keyed={([group]) => group}>
              {(entry) => (
                <div style={{ 'margin-bottom': 'var(--space-5)' }}>
                  <div
                    style={{
                      'font-weight': 600,
                      'font-size': 'var(--text-sm)',
                      color: 'var(--accent)',
                      'margin-bottom': 'var(--space-2)',
                      'text-transform': 'uppercase',
                      'letter-spacing': '0.04em'
                    }}
                  >
                    {entry()[0]}
                  </div>
                  <div style={{ display: 'flex', 'flex-direction': 'column', gap: '8px' }}>
                    <For each={entry()[1]} keyed={(row) => row.id}>
                      {(row) => (
                        <Card>
                          <button
                            type="button"
                            onClick={() => {
                              if (isFailedCheck(row())) {
                                setExpanded((ids) => {
                                  const next = new Set(ids)
                                  if (next.has(row().id)) next.delete(row().id)
                                  else next.add(row().id)
                                  return next
                                })
                              }
                            }}
                            style={{
                              width: '100%',
                              display: 'flex',
                              'align-items': 'center',
                              gap: '12px',
                              background: 'transparent',
                              border: 'none',
                              padding: 0,
                              'text-align': 'left',
                              cursor: isFailedCheck(row()) ? 'pointer' : 'default'
                            }}
                          >
                            <span
                              style={{
                                display: 'flex',
                                color: statusColor(row()),
                                'flex-shrink': 0
                              }}
                            >
                              <Show when={row().status === 'checking'} fallback={<Icon name={statusIcon(row().status)} size={16} />}>
                                <Spinner size="sm" />
                              </Show>
                            </span>
                            <div style={{ flex: 1, 'min-width': 0 }}>
                              <div style={{ 'font-weight': 600 }}>{row().name}</div>
                              <div
                                style={{
                                  color: 'var(--fg-secondary)',
                                  'font-size': 'var(--text-sm)',
                                  'margin-top': '2px'
                                }}
                              >
                                {row().detail ?? row().status}
                              </div>
                            </div>
                            <Badge tone={statusTone(row())}>{row().status}</Badge>
                          </button>
                          <Show when={expanded().has(row().id)}>
                            <Callout tone="info" class="health-install">
                              <Icon name="info" size={16} />
                              <div>
                                <div>{row().installInstructions ?? row().detail ?? row().status}</div>
                                <Show when={row().installURL}>
                                  {(url) => (
                                    <button
                                      type="button"
                                      class="mono health-install-link"
                                      onClick={() => openExternal(url())}
                                    >
                                      {url()}
                                      <Icon name="external-link" size={14} />
                                    </button>
                                  )}
                                </Show>
                              </div>
                            </Callout>
                          </Show>
                        </Card>
                      )}
                    </For>
                  </div>
                </div>
              )}
            </For>
          </Show>
        </Show>
      </div>
    </div>
  )
}

function isFailedCheck(row: HealthRow): boolean {
  return row.status === 'failing' || row.status === 'missing'
}

function statusColor(row: HealthRow): string {
  switch (row.status) {
    case 'available':
      return 'var(--success)'
    case 'failing':
      return 'var(--error)'
    case 'missing':
      return row.detail?.includes('(optional)') ? 'var(--warning)' : 'var(--error)'
    case 'disabled':
      return 'var(--fg-muted)'
    default:
      return 'var(--fg-secondary)'
  }
}

function statusTone(row: HealthRow): BadgeTone {
  switch (row.status) {
    case 'available':
      return 'success'
    case 'failing':
      return 'error'
    case 'missing':
      return row.detail?.includes('(optional)') ? 'warning' : 'error'
    case 'disabled':
      return 'neutral'
    case 'checking':
      return 'info'
    default:
      return 'info'
  }
}

function statusIcon(status: HealthStatus): IconName {
  switch (status) {
    case 'available':
      return 'check'
    case 'failing':
      return 'x'
    case 'missing':
      return 'alert-triangle'
    case 'disabled':
      return 'info'
    default:
      return 'activity'
  }
}
