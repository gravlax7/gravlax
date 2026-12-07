import { For, Show, createMemo, createSignal } from 'solid-js'
import type { Config } from '@shared/types/config'
import type {
  SeedTask,
  SeedTaskStatus,
  UploadFlowStateJSON,
  UploadSubmission
} from '@shared/types'
import { UPLOAD_TRACKER_IDS, trackerCode } from '@shared/trackers'
import { etaSeconds, formatByteSize, formatEta, formatTransferRate } from '@shared/format'
import { TrackerIcon, trackerLabel } from '../../../components/TrackerIcon'
import { SubmissionLinks } from '../SubmissionLinks'
import { Badge, Button, Callout, Card, EmptyState, Icon, ProgressBar, type BadgeTone } from '../../../ui'

/** Transfers and copies both move the release; injects hand it to the client. */
function isPlacement(task: SeedTask): boolean {
  return task.kind === 'transfer' || task.kind === 'copy'
}

function shownBytesTransferred(task: SeedTask): number {
  if (task.status === 'done' && task.bytesTotal !== undefined) return task.bytesTotal
  return task.bytesTransferred ?? 0
}

function shownFilesTransferred(task: SeedTask): number {
  if (task.status === 'done' && task.filesTotal !== undefined) return task.filesTotal
  return task.filesTransferred ?? 0
}

export function SeedStep(props: {
  state: UploadFlowStateJSON
  config: Config
  onRetry: () => void
}) {
  const seed = createMemo(() => props.state.seed ?? { phase: 'idle' as const, tasks: [] })
  const tasks = createMemo(() => seed().tasks ?? [])
  const phase = createMemo(() => seed().phase ?? 'idle')
  const uploadDone = createMemo(() => props.state.upload?.phase === 'done')
  const hasCompleted = createMemo(() => tasks().some((t) => t.status === 'done'))
  const torrents = createMemo(() =>
    (props.state.upload?.submissions ?? []).filter(
      (submission) => submission.status === 'done' && Boolean(submission.torrentPath)
    )
  )
  const trackerLinks = createMemo(() => {
    const done = (props.state.upload?.submissions ?? []).filter((s) => s.status === 'done')
    return UPLOAD_TRACKER_IDS.flatMap((trackerId) => {
      const submissions = done.filter((s) => s.trackerId === trackerId)
      if (submissions.length === 0) return []
      return [{ trackerId, groupUrl: submissions.find((s) => s.groupUrl)?.groupUrl, submissions }]
    })
  })
  const formatLabel = (submission: UploadSubmission): string =>
    props.state.upload?.formats?.find((f) => f.id === submission.formatId)?.label ??
    submission.label
  const torrentFolder = createMemo(() => props.config.directories.torrents.trim())
  const clientSavePath = createMemo(() => {
    const explicit = props.config.torrentClient.savePath.trim()
    if (explicit) return explicit
    return props.config.transfer.enabled
      ? props.config.transfer.remotePath.trim()
      : props.config.directories.seeding.trim()
  })
  const [saving, setSaving] = createSignal<string | null>(null)
  const [copiedSubmission, setCopiedSubmission] = createSignal<string | null>(null)
  const [saveMessage, setSaveMessage] = createSignal<{
    tone: 'info' | 'error'
    text: string
  } | null>(null)

  const saveOne = async (submission: UploadSubmission): Promise<void> => {
    setSaving(submission.id)
    setSaveMessage(null)
    const result = await window.gravlax.upload.saveTorrent(submission.id)
    setSaving(null)
    if (!result.ok) {
      if ('canceled' in result) return
      setSaveMessage({ tone: 'error', text: result.error })
      return
    }
    setSaveMessage({ tone: 'info', text: `Saved ${fileName(result.paths[0] ?? '')}.` })
  }

  const saveAll = async (): Promise<void> => {
    setSaving('all')
    setSaveMessage(null)
    const result = await window.gravlax.upload.saveTorrents()
    setSaving(null)
    if (!result.ok) {
      if ('canceled' in result) return
      setSaveMessage({ tone: 'error', text: result.error })
      return
    }
    setSaveMessage({
      tone: 'info',
      text: `Saved ${result.paths.length} torrent file${result.paths.length === 1 ? '' : 's'}.`
    })
  }

  const copyDataPath = async (submissionId: string, path: string): Promise<void> => {
    try {
      await window.gravlax.clipboard.writeText(path)
      setCopiedSubmission(submissionId)
      window.setTimeout(() => {
        if (copiedSubmission() === submissionId) setCopiedSubmission(null)
      }, 2000)
    } catch (err) {
      setSaveMessage({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Could not copy the path.'
      })
    }
  }

  const totals = createMemo(() => {
    const placements = tasks().filter(isPlacement)
    return {
      count: tasks().length,
      finished: tasks().filter((t) => t.status === 'done' || t.status === 'skipped').length,
      bytesTransferred: placements.reduce((sum, t) => sum + shownBytesTransferred(t), 0),
      bytesTotal: placements.reduce((sum, t) => sum + (t.bytesTotal ?? 0), 0),
      // Only one placement runs at a time, so summing is the aggregate rate.
      bytesPerSecond: placements.reduce((sum, t) => sum + (t.bytesPerSecond ?? 0), 0)
    }
  })

  const summary = createMemo(() => {
    const t = totals()
    const parts = [`${t.finished} of ${t.count}`]
    if (t.bytesTotal > 0) {
      parts.push(`${formatByteSize(t.bytesTransferred)} / ${formatByteSize(t.bytesTotal)}`)
    }
    const rate = formatTransferRate(t.bytesPerSecond)
    if (rate) parts.push(rate)
    const eta = formatEta(etaSeconds(t.bytesTransferred, t.bytesTotal, t.bytesPerSecond))
    if (eta && phase() === 'running') parts.push(`~${eta} left`)
    return parts.join(' · ')
  })

  return (
    <div class="flex flex-col gap-4">
      <Show when={!uploadDone()}>
        <EmptyState
          icon="activity"
          title="Seed"
          description="Submit the upload first. Seeding runs after the tracker upload succeeds."
        />
      </Show>

      <Show when={uploadDone()}>
        <div class="text-lg font-medium">Seed</div>

        <Show when={trackerLinks().length > 0}>
          <Card class="flex flex-col gap-3">
            <div class="text-md font-medium">Uploaded</div>
            <div class="flex flex-col gap-2">
              <For each={trackerLinks()}>
                {(entry) => (
                  <div class="flex flex-col gap-2 p-3 border border-border rounded-sm bg-raised">
                    <div class="flex items-center justify-between gap-2 font-medium">
                      <div class="flex items-center gap-2">
                        <TrackerIcon trackerId={entry.trackerId} size={18} alt="" />
                        <span>{trackerLabel(entry.trackerId)}</span>
                      </div>
                      <Show when={entry.groupUrl}>
                        {(url) => (
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => void window.gravlax.shell.openExternal(url())}
                          >
                            <Icon name="external-link" size={14} />
                            Open group
                          </Button>
                        )}
                      </Show>
                    </div>
                    <For each={entry.submissions}>
                      {(submission) => (
                        <div class="flex items-center flex-wrap gap-3 text-sm text-fg-secondary">
                          <span>{formatLabel(submission)}</span>
                          <SubmissionLinks
                            submission={submission}
                            sourceMedia={props.state.draft.sourceMedia}
                          />
                        </div>
                      )}
                    </For>
                  </div>
                )}
              </For>
            </div>
          </Card>
        </Show>

        <Card class="flex flex-col gap-3">
          <div class="flex items-start justify-between gap-3">
            <div class="min-w-0">
              <div class="text-md font-medium">Seeding</div>
              <div class="text-fg-muted text-sm">
                {phaseLabel(phase())}
                <Show when={seed().error}> — {seed().error}</Show>
              </div>
              <Show when={tasks().length > 0}>
                <div class="font-mono mt-1 text-sm text-fg-muted">{summary()}</div>
              </Show>
            </div>
            <Show when={phase() === 'failed' || phase() === 'done'}>
              <Button variant="secondary" size="sm" onClick={() => props.onRetry()}>
                <Icon name="refresh-cw" size={14} />
                {hasCompleted() ? 'Retry failed' : 'Retry'}
              </Button>
            </Show>
          </div>

          <Show when={phase() === 'running' && totals().bytesTotal > 0}>
            <ProgressBar
              value={totals().bytesTransferred}
              max={totals().bytesTotal}
              tone="accent"
              label="Overall seeding progress"
            />
          </Show>

          <Show when={tasks().length === 0 && phase() !== 'running'}>
            <Callout tone="info">
              {torrents().length > 0
                ? 'No automatic placement is configured. The release data remains in the working copy.'
                : 'Seedbox, seeding folder and torrent client are all off, or no torrents were created.'}
            </Callout>
          </Show>

          <Show when={tasks().length > 0}>
            <div class="flex flex-col gap-3">
              <For each={tasks()}>{(task) => <SeedTaskRow task={task} />}</For>
            </div>
          </Show>
        </Card>

        <Show when={torrents().length > 0}>
          <Card class="flex flex-col gap-3">
            <div class="flex items-start justify-between gap-3">
              <div>
                <div class="text-md font-medium">Torrent files</div>
                <div class="text-fg-muted text-sm">Save or reveal the generated .torrent files.</div>
              </div>
              <div class="flex items-center gap-2">
                <Show when={torrentFolder()}>
                  {(folder) => (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => void window.gravlax.shell.openPath(folder())}
                    >
                      <Icon name="folder" size={14} />
                      Open folder
                    </Button>
                  )}
                </Show>
                <Button
                  variant="secondary"
                  size="sm"
                  loading={saving() === 'all'}
                  disabled={saving() !== null}
                  onClick={() => void saveAll()}
                >
                  <Icon name="download" size={14} />
                  Save all
                </Button>
              </div>
            </div>

            <Show when={!props.config.torrentClient.enabled}>
              <Callout tone="info">
                Add each .torrent file to your client. When asked for a save location, select the
                matching client save location shown below—not the .torrent file folder. You can still
                finish this upload now.
              </Callout>
            </Show>

            <div class="flex flex-col gap-2">
              <For each={torrents()}>
                {(submission) => (
                  <div class="flex flex-col @xl:flex-row items-start justify-between gap-3 p-3 border border-border rounded-sm bg-raised">
                    <div class="flex-1 min-w-0">
                      <div class="flex items-center gap-2 mb-2">
                        <TrackerIcon trackerId={submission.trackerId} size={18} alt="" />
                        <span>{submission.label}</span>
                      </div>
                      <div
                        class="font-mono text-fg-muted text-sm truncate"
                        title={submission.torrentPath}
                      >
                        Torrent file: {submission.torrentPath}
                      </div>
                      <Show when={clientSavePath()}>
                        {(value) => (
                          <div class="flex items-center gap-2">
                            <div
                              class="font-mono text-fg-muted text-sm truncate min-w-0"
                              title={value()}
                            >
                              Client save location: {value()}
                            </div>
                            <Button
                              variant="ghost"
                              size="sm"
                              class="shrink-0"
                              onClick={() => void copyDataPath(submission.id, value())}
                            >
                              <Show when={copiedSubmission() === submission.id}>
                                <Icon name="check" size={14} />
                              </Show>
                              {copiedSubmission() === submission.id ? 'Copied' : 'Copy path'}
                            </Button>
                          </div>
                        )}
                      </Show>
                    </div>
                    <div class="flex items-center gap-2 shrink-0">
                      <Button
                        variant="secondary"
                        size="sm"
                        loading={saving() === submission.id}
                        disabled={saving() !== null}
                        onClick={() => void saveOne(submission)}
                      >
                        <Icon name="download" size={14} />
                        Save as
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() =>
                          void window.gravlax.shell.revealPath(submission.torrentPath!)
                        }
                      >
                        Reveal
                      </Button>
                    </div>
                  </div>
                )}
              </For>
            </div>

            <Show when={saveMessage()}>
              {(message) => <Callout tone={message().tone}>{message().text}</Callout>}
            </Show>
          </Card>
        </Show>
      </Show>
    </div>
  )
}

function fileName(path: string): string {
  return path.split(/[\\/]/).pop() || 'torrent file'
}

function SeedTaskRow(props: { task: SeedTask }) {
  const running = () => props.task.status === 'running'
  const done = () => props.task.status === 'done'
  const showBar = () => isPlacement(props.task) && (props.task.bytesTotal ?? 0) > 0

  const stats = createMemo(() => {
    const task = props.task
    if (!isPlacement(task)) return ''
    const parts: string[] = []
    if ((task.bytesTotal ?? 0) > 0) {
      parts.push(
        done()
          ? formatByteSize(task.bytesTotal!)
          : `${formatByteSize(task.bytesTransferred ?? 0)} / ${formatByteSize(task.bytesTotal!)}`
      )
    }
    if (task.hardlinked) {
      // A hardlinked folder is instant and moves no bytes; a rate here would
      // read as absurd rather than fast.
      parts.push('hardlinked')
    } else {
      const rate = formatTransferRate(task.bytesPerSecond)
      if (rate && running()) parts.push(rate)
      const eta = formatEta(
        etaSeconds(task.bytesTransferred, task.bytesTotal, task.bytesPerSecond)
      )
      if (eta && running()) parts.push(`~${eta} left`)
    }
    if ((task.filesTotal ?? 0) > 0) {
      parts.push(`${shownFilesTransferred(task)}/${task.filesTotal} files`)
    }
    return parts.join(' · ')
  })

  return (
    <div class="flex flex-col gap-2 p-3 border border-border rounded-sm bg-raised">
      <div class="flex items-center justify-between gap-3">
        <div class="flex items-center gap-2 min-w-0">
          <span class="text-fg-muted text-sm">{kindLabel(props.task.kind)}</span>
          <Show when={props.task.trackerId}>
            {(id) => (
              <span class="inline-flex items-center gap-1 shrink-0">
                <TrackerIcon trackerId={id()} size={18} alt="" />
                <Badge tone="neutral">{trackerCode(id())}</Badge>
              </span>
            )}
          </Show>
          <span>{props.task.label.replace(/^(Transfer|Copy|Inject)\s+/, '')}</span>
        </div>
        <Badge tone={statusTone(props.task.status)}>{statusLabel(props.task.status)}</Badge>
      </div>

      <Show when={showBar()}>
        <ProgressBar
          value={shownBytesTransferred(props.task)}
          max={props.task.bytesTotal ?? 0}
          tone={done() ? 'success' : 'accent'}
        />
      </Show>

      <Show when={stats()}>
        <div class="font-mono text-sm text-fg-muted">{stats()}</div>
      </Show>

      <Show when={props.task.detail}>
        {/* Release paths run long. Truncating keeps the row height fixed while the
         * current file changes many times a second, which reflow would make unreadable. */}
        <div class="font-mono text-sm text-fg-secondary truncate">{props.task.detail}</div>
      </Show>
    </div>
  )
}

function kindLabel(kind: SeedTask['kind']): string {
  if (kind === 'transfer') return 'Transfer'
  if (kind === 'copy') return 'Copy'
  return 'Inject'
}

function phaseLabel(phase: string): string {
  switch (phase) {
    case 'running':
      return 'Seeding in progress'
    case 'done':
      return 'Seeding finished'
    case 'failed':
      return 'Seeding finished with errors'
    default:
      return 'Waiting to seed'
  }
}

function statusLabel(status: SeedTaskStatus): string {
  switch (status) {
    case 'pending':
      return 'Pending'
    case 'running':
      return 'Running'
    case 'done':
      return 'Done'
    case 'failed':
      return 'Failed'
    case 'skipped':
      return 'Skipped'
  }
}

function statusTone(status: SeedTaskStatus): BadgeTone {
  switch (status) {
    case 'done':
      return 'success'
    case 'failed':
      return 'error'
    case 'running':
      return 'accent'
    case 'skipped':
      return 'warning'
    default:
      return 'neutral'
  }
}
