import { For, Show, createSignal } from 'solid-js'
import type { JSX } from '@solidjs/web'
import type {
  UploadStartEntries,
  UploadStartNewEntry,
  UploadStartResumeEntry,
  UploadedReleaseRecord,
  UploadedSubmissionSummary
} from '@shared/types'
import { UPLOAD_STEPS } from '@shared/upload/stepGating'
import { TrackerIcon, trackerLabel } from '../../components/TrackerIcon'
import { Modal } from '../../components/Modal'
import { Badge, Button, Callout, EmptyState, Icon, IconButton, Spinner } from '../../ui'

export function UploadStartMenu(props: {
  entries: UploadStartEntries | null
  loading: boolean
  toolsBlockedReason: string | null
  onRefresh: () => void
  onOpenPath: (path: string) => void
  onResume: (entry: UploadStartResumeEntry) => void
  onRestart: (entry: UploadStartResumeEntry) => void
  onRemove: (entry: UploadStartResumeEntry) => void
  onUploaded: (entry: UploadedReleaseRecord) => void
  onOpenHealth: () => void
}) {
  const [dragging, setDragging] = createSignal(false)
  const [confirmRemove, setConfirmRemove] = createSignal<UploadStartResumeEntry | null>(null)
  const count = () => {
    const entries = props.entries
    return entries
      ? entries.newEntries.length + entries.resumeEntries.length + entries.uploadedEntries.length
      : 0
  }

  const blocked = () => props.toolsBlockedReason != null

  const browse = async (): Promise<void> => {
    if (blocked()) return
    const path = await window.gravlax.dialog.pickDirectory()
    if (path) props.onOpenPath(path)
  }

  const onDrop = (event: DragEvent): void => {
    event.preventDefault()
    setDragging(false)
    if (blocked()) return
    const file = event.dataTransfer?.files[0]
    if (!file) return
    const path = window.gravlax.files.getPathForFile(file)
    if (path) props.onOpenPath(path)
  }

  return (
    <div class="upload-start-screen">
      <header class="upload-start-header">
        <div>
          <h1 class="upload-start-title">Upload</h1>
          <p class="upload-start-subtitle">Start a release or pick up where you left off.</p>
        </div>
        <div class="upload-start-actions">
          <Button variant="ghost" onClick={props.onRefresh} disabled={props.loading}>
            <Icon name="refresh-cw" size={14} /> Refresh
          </Button>
        </div>
      </header>

      <div class="upload-start-body">
        <div class="content-frame upload-start-content">
          <div
            class={`upload-start-picker ${dragging() ? 'upload-start-picker-active' : ''} ${blocked() ? 'upload-start-picker-blocked' : ''}`}
          >
            <div
              class="upload-start-drop"
              onDragOver={(event) => {
                event.preventDefault()
                if (blocked()) return
                setDragging(true)
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={onDrop}
            >
              <Icon name="folder" size={16} />
              <span>Drop a release folder here</span>
            </div>
            <span class="upload-start-picker-or">or</span>
            <Button variant="secondary" size="sm" onClick={() => void browse()} disabled={blocked()}>
              <Icon name="folder" size={14} /> Browse…
            </Button>
          </div>

          <Show when={props.toolsBlockedReason}>
            {(reason) => (
              <Callout tone="error">
                <Icon name="alert-triangle" size={16} />
                <div class="upload-start-tools-block">
                  <div>{reason()}</div>
                  <Button variant="secondary" size="sm" onClick={props.onOpenHealth}>
                    Open Healthchecks
                  </Button>
                </div>
              </Callout>
            )}
          </Show>

          <Show when={props.entries?.sourceError}>
            {(error) => <div class="ui-callout ui-callout-error">{error()}</div>}
          </Show>

          <Show when={props.loading && !props.entries}>
            <div class="upload-start-loading"><Spinner /> Loading releases…</div>
          </Show>

          <Show when={props.entries?.newEntries.length}>
            <StartSection title="New" count={props.entries!.newEntries.length}>
              <For each={props.entries!.newEntries}>
                {(entry: UploadStartNewEntry) => (
                  <StartRow
                    name={entry.name}
                    path={entry.sourcePath}
                    icon="plus"
                    disabled={blocked()}
                    onClick={() => props.onOpenPath(entry.sourcePath)}
                  />
                )}
              </For>
            </StartSection>
          </Show>

          <Show when={props.entries?.resumeEntries.length}>
            <StartSection title="Resume" count={props.entries!.resumeEntries.length}>
              <For each={props.entries!.resumeEntries}>
                {(entry) => (
                  <StartRow
                    name={entry.name}
                    path={entry.sourcePath}
                    icon="refresh-cw"
                    warning={!entry.sourceExists}
                    badge={UPLOAD_STEPS.find((step) => step.id === entry.currentStepID)?.title ?? 'File Checks'}
                    disabled={blocked()}
                    onClick={() => props.onResume(entry)}
                    action={
                      entry.sourceExists
                        ? { label: 'Restart', onClick: () => props.onRestart(entry) }
                        : undefined
                    }
                    onRemove={() => setConfirmRemove(entry)}
                    removeDisabled={props.loading}
                  />
                )}
              </For>
            </StartSection>
          </Show>

          <Show when={props.entries?.uploadedEntries.length}>
            <StartSection title="Uploaded" count={props.entries!.uploadedEntries.length}>
              <For each={props.entries!.uploadedEntries}>
                {(entry) => (
                  <StartRow
                    name={entry.title || entry.name}
                    subtitle={entry.artists.join(', ') || undefined}
                    icon="check"
                    badge={new Date(entry.completedAt).toLocaleDateString()}
                    onClick={() => props.onUploaded(entry)}
                  />
                )}
              </For>
            </StartSection>
          </Show>

          <Show when={props.entries && count() === 0 && !props.loading}>
            <EmptyState
              icon="folder"
              title="No releases yet"
              description="Add folders to your source directory or browse to a release folder."
            />
          </Show>
        </div>
      </div>

      <Show when={confirmRemove()}>
        {(entry) => (
          <Modal
            title="Remove saved upload?"
            description={
              entry().sourceExists
                ? `This permanently deletes the saved working copy for "${entry().name}". Your original release folder will not be deleted.`
                : `This permanently deletes the saved working copy for "${entry().name}". The original release folder is no longer at its saved path.`
            }
            options={['Remove', 'Cancel']}
            destructiveIndex={0}
            defaultIndex={1}
            onChoose={(index) => {
              const target = entry()
              setConfirmRemove(null)
              if (index === 0) props.onRemove(target)
            }}
          />
        )}
      </Show>
    </div>
  )
}

function StartSection(props: { title: string; count: number; children: JSX.Element }) {
  return (
    <section class="upload-start-section">
      <div class="upload-start-section-heading">
        <h2>{props.title}</h2>
        <span>{props.count}</span>
      </div>
      <div class="upload-start-list">{props.children}</div>
    </section>
  )
}

function StartRow(props: {
  name: string
  path?: string
  subtitle?: string
  icon: 'plus' | 'refresh-cw' | 'check'
  badge?: string
  warning?: boolean
  disabled?: boolean
  onClick: () => void
  action?: { label: string; onClick: () => void }
  onRemove?: () => void
  removeDisabled?: boolean
}) {
  return (
    <div class="upload-start-row">
      <button type="button" class="upload-start-row-open" disabled={props.disabled} onClick={props.onClick}>
        <span class={`upload-start-row-icon upload-start-row-icon-${props.icon}`}>
          <Icon name={props.warning ? 'alert-triangle' : props.icon} size={15} />
        </span>
        <span class="upload-start-row-text">
          <span class="upload-start-row-name">{props.name}</span>
          <Show when={props.path}>
            {(path) => <span class="upload-start-row-path mono">{path()}</span>}
          </Show>
          <Show when={props.subtitle}>
            {(subtitle) => <span class="upload-start-row-subtitle">{subtitle()}</span>}
          </Show>
        </span>
        <Show when={props.badge}>
          <Badge tone={props.warning ? 'warning' : 'neutral'}>{props.badge}</Badge>
        </Show>
        <Icon name="chevron-right" size={14} />
      </button>
      <Show when={props.action || props.onRemove}>
        <div class="upload-start-row-actions">
          <Show when={props.action}>
            {(action) => (
              <Button variant="ghost" size="sm" class="upload-start-row-action" disabled={props.disabled} onClick={action().onClick}>
                <Icon name="refresh-cw" size={14} /> {action().label}
              </Button>
            )}
          </Show>
          <Show when={props.onRemove}>
            {(onRemove) => (
              <IconButton
                icon="trash-2"
                label="Remove saved upload"
                size="sm"
                class="upload-start-row-remove"
                disabled={props.removeDisabled}
                onClick={onRemove()}
              />
            )}
          </Show>
        </div>
      </Show>
    </div>
  )
}

export function UploadedSummary(props: {
  entry: UploadedReleaseRecord
  onBack: () => void
}) {
  const heading = () => {
    const artists = props.entry.artists.join(', ')
    return [artists, props.entry.title].filter(Boolean).join(' — ') || props.entry.name
  }
  return (
    <div class="upload-start-screen">
      <header class="upload-start-header">
        <div>
          <Button variant="ghost" size="sm" onClick={props.onBack}>
            <Icon name="chevron-left" size={14} /> Uploads
          </Button>
          <h1 class="upload-start-title upload-summary-title">{heading()}</h1>
          <p class="upload-start-subtitle">
            Uploaded {new Date(props.entry.completedAt).toLocaleString()}
          </p>
        </div>
      </header>
      <div class="upload-start-body">
        <div class="content-frame upload-summary">
          <Show when={props.entry.year}>
            {(year) => (
              <div class="upload-summary-meta">
                <div><span>Year</span><strong>{year()}</strong></div>
              </div>
            )}
          </Show>
          <section class="upload-start-section">
            <div class="upload-start-section-heading"><h2>Tracker uploads</h2></div>
            <div class="upload-start-list">
              <For each={props.entry.submissions} fallback={<div class="upload-summary-empty">No tracker links were saved.</div>}>
                {(submission) => (
                  <button
                    type="button"
                    class="upload-start-row upload-summary-row"
                    disabled={!submission.url}
                    onClick={() => submission.url && void window.gravlax.shell.openExternal(submission.url)}
                  >
                    <span class="upload-start-row-icon">
                      <TrackerIcon trackerId={submission.trackerId} size={20} />
                    </span>
                    <span class="upload-start-row-text">
                      <span class="upload-start-row-name">{submissionFormatLabel(submission)}</span>
                      <span class="upload-start-row-path">{trackerLabel(submission.trackerId)}</span>
                    </span>
                    <Show when={submission.url}><Icon name="external-link" size={14} /></Show>
                  </button>
                )}
              </For>
            </div>
          </section>
        </div>
      </div>
    </div>
  )
}

function submissionFormatLabel(submission: UploadedSubmissionSummary): string {
  const prefix = `${trackerLabel(submission.trackerId)} · `
  return submission.label.startsWith(prefix) ? submission.label.slice(prefix.length) : submission.label
}
