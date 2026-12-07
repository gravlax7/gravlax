import { For, Show, createMemo, createSignal, onSettled } from 'solid-js'
import type { HealthResult, HealthRow, HealthStatus } from '@shared/types'
import { isEditableTarget } from '../keybinds'
import {
  Badge,
  Button,
  Callout,
  Card,
  ContentFrame,
  EmptyState,
  Icon,
  Spinner,
  type BadgeTone,
  type IconName
} from '../ui'

export function HealthcheckScreen(props: {
  result: HealthResult | null
  loading: boolean
  onRefresh: () => void
}) {
  const [reportCopied, setReportCopied] = createSignal(false)
  const [diagnosticError, setDiagnosticError] = createSignal('')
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
      const report = await window.gravlax.diagnostics.report()
      await window.gravlax.clipboard.writeText(report)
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
      await window.gravlax.diagnostics.revealLogs()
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
    <div class="flex-1 overflow-auto p-4">
      <ContentFrame>
        <div class="flex justify-between items-start mb-5 gap-3">
          <div>
            <div class="font-bold text-xl">Healthchecks</div>
            <div class="text-fg-secondary mt-1">
              {props.result?.overview ?? 'Checking dependencies…'}
            </div>
            <Show when={checkedAt()}>
              {(at) => (
                <div class="text-fg-muted text-sm mt-1.5">
                  Last checked {at().toLocaleTimeString()}
                </div>
              )}
            </Show>
          </div>
          <div class="flex gap-2 items-center flex-wrap justify-end">
            <Button variant="ghost" onClick={() => void copyReport()}>
              {reportCopied() ? 'Copied report' : 'Copy tracker report'}
            </Button>
            <Button variant="ghost" onClick={() => void revealLogs()}>
              <Icon name="folder" size={14} />
              Reveal logs
            </Button>
            <Button variant="secondary" loading={props.loading} onClick={() => props.onRefresh()}>
              <Show when={!props.loading}>
                <Icon name="refresh-cw" size={14} />
              </Show>
              Refresh
            </Button>
          </div>
        </div>

        <Show when={diagnosticError()}>
          <Callout tone="error" class="mb-4">
            <Icon name="alert-triangle" size={16} />
            <div>{diagnosticError()}</div>
          </Callout>
        </Show>

        <Show
          when={props.result}
          fallback={
            <div class="flex justify-center p-12">
              <Spinner size="lg" />
            </div>
          }
        >
          <Show
            when={(props.result?.rows.length ?? 0) > 0}
            fallback={
              <EmptyState icon="activity" title="No health checks" description="Nothing to report." />
            }
          >
            <For each={groups()} keyed={([group]) => group}>
              {(entry) => (
                <div class="mb-5">
                  <div class="font-semibold text-sm text-accent mb-2 uppercase tracking-[0.04em]">
                    {entry()[0]}
                  </div>
                  <div class="flex flex-col gap-2">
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
                            class={[
                              'w-full flex items-center gap-3 bg-transparent border-0 p-0 text-left',
                              isFailedCheck(row()) ? 'cursor-pointer' : 'cursor-default'
                            ]}
                          >
                            <span class={['flex shrink-0', statusColorClass(row())]}>
                              <Show
                                when={row().status === 'checking'}
                                fallback={<Icon name={statusIcon(row().status)} size={16} />}
                              >
                                <Spinner size="sm" />
                              </Show>
                            </span>
                            <div class="flex-1 min-w-0">
                              <div class="font-semibold">{row().name}</div>
                              <div class="text-fg-secondary text-sm mt-0.5">
                                {row().detail ?? row().status}
                              </div>
                            </div>
                            <Badge tone={statusTone(row())}>{row().status}</Badge>
                          </button>
                          <Show when={expanded().has(row().id)}>
                            <Callout tone="info" class="mt-3">
                              <Icon name="info" size={16} />
                              <div>
                                <div>{row().installInstructions ?? row().detail ?? row().status}</div>
                                <Show when={row().installURL}>
                                  {(url) => (
                                    <Button
                                      variant="link"
                                      class="font-mono mt-1.5"
                                      onClick={() => void window.gravlax.shell.openExternal(url())}
                                    >
                                      {url()}
                                      <Icon name="external-link" size={14} />
                                    </Button>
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
      </ContentFrame>
    </div>
  )
}

function isFailedCheck(row: HealthRow): boolean {
  return row.status === 'failing' || row.status === 'missing'
}

function statusColorClass(row: HealthRow): string {
  switch (row.status) {
    case 'available':
      return 'text-success'
    case 'failing':
      return 'text-error'
    case 'missing':
      return row.detail?.includes('(optional)') ? 'text-warning' : 'text-error'
    case 'disabled':
      return 'text-fg-muted'
    default:
      return 'text-fg-secondary'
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
