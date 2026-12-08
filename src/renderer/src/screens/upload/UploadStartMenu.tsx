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
import {
  Badge,
  Button,
  Callout,
  ContentFrame,
  EmptyState,
  Icon,
  IconButton,
  Modal,
  Spinner
} from '../../ui'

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
    <div class="flex flex-col flex-1 min-h-0">
      <header class="flex items-start justify-between gap-4 p-4 border-b border-border bg-surface">
        <div>
          <h1 class="m-0 text-xl font-bold leading-[1.25]">Upload</h1>
          <p class="mt-1 mb-0 text-fg-secondary text-sm">
            Start a release or pick up where you left off.
          </p>
        </div>
        <div class="flex gap-2">
          <Button variant="ghost" onClick={props.onRefresh} disabled={props.loading}>
            <Icon name="refresh-cw" size={14} /> Refresh
          </Button>
        </div>
      </header>

      <div class="flex-1 min-h-0 overflow-auto p-4">
        <ContentFrame class="flex flex-col gap-4">
          <div
            class={[
              'flex items-center gap-2 min-h-16 p-2 border border-dashed rounded-md transition-colors duration-120 ease-snappy @max-2xl:pl-3',
              dragging()
                ? 'border-accent bg-accent-dim'
                : 'border-border-strong bg-raised',
              blocked() && 'opacity-55 pointer-events-none'
            ]}
          >
            <div
              class="flex-1 flex items-center justify-center gap-2 min-h-[46px] text-fg-secondary text-sm @max-2xl:justify-start"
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
            <span class="text-fg-muted text-sm @max-2xl:hidden">or</span>
            <Button
              variant="secondary"
              size="sm"
              class="shrink-0 mr-1"
              onClick={() => void browse()}
              disabled={blocked()}
            >
              <Icon name="folder" size={14} /> Browse…
            </Button>
          </div>

          <Show when={props.toolsBlockedReason}>
            {(reason) => (
              <Callout tone="error">
                <Icon name="alert-triangle" size={16} />
                <div class="flex flex-col items-start gap-2">
                  <div>{reason()}</div>
                  <Button variant="secondary" size="sm" onClick={props.onOpenHealth}>
                    Open Healthchecks
                  </Button>
                </div>
              </Callout>
            )}
          </Show>

          <Show when={props.entries?.sourceError}>
            {(error) => <Callout tone="error">{error()}</Callout>}
          </Show>

          <Show when={props.loading && !props.entries}>
            <div class="flex items-center justify-center gap-2 p-6 text-fg-secondary">
              <Spinner /> Loading releases…
            </div>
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
        </ContentFrame>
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
    <section class="flex flex-col gap-2">
      <div class="flex items-center gap-2 text-fg-secondary">
        <h2 class="m-0 text-sm font-semibold uppercase tracking-[0.04em]">{props.title}</h2>
        <span class="text-fg-muted text-sm">{props.count}</span>
      </div>
      <div class="overflow-hidden border border-border rounded-md bg-surface">{props.children}</div>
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
  const iconTone = () =>
    props.icon === 'plus'
      ? 'text-accent'
      : props.icon === 'check'
        ? 'text-success'
        : 'text-fg-secondary'

  return (
    <div class="w-full min-h-12 flex items-center border-b border-border last:border-b-0 text-fg text-left">
      <button
        type="button"
        class="min-w-0 flex-1 min-h-12 flex items-center gap-3 py-2 px-3 border-0 bg-transparent text-inherit text-left transition-colors duration-120 ease-snappy enabled:hover:bg-hover disabled:cursor-default disabled:opacity-55"
        disabled={props.disabled}
        onClick={props.onClick}
      >
        <span class={['size-7 grid place-items-center shrink-0 rounded-sm bg-hover', iconTone()]}>
          <Icon name={props.warning ? 'alert-triangle' : props.icon} size={15} />
        </span>
        <span class="min-w-0 flex-1 flex flex-col gap-px">
          <span class="truncate text-sm font-medium">{props.name}</span>
          <Show when={props.path}>
            {(path) => (
              <span class="truncate text-fg-muted text-xs font-mono">{path()}</span>
            )}
          </Show>
          <Show when={props.subtitle}>
            {(subtitle) => <span class="truncate text-fg-muted text-xs">{subtitle()}</span>}
          </Show>
        </span>
        <Show when={props.badge}>
          <Badge tone={props.warning ? 'warning' : 'neutral'}>{props.badge}</Badge>
        </Show>
        <Icon name="chevron-right" size={14} />
      </button>
      <Show when={props.action || props.onRemove}>
        <div class="flex items-center gap-1 mr-2 shrink-0">
          <Show when={props.action}>
            {(action) => (
              <Button
                variant="ghost"
                size="sm"
                class="shrink-0"
                disabled={props.disabled}
                onClick={action().onClick}
              >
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
                tone="danger"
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
    <div class="flex flex-col flex-1 min-h-0">
      <header class="flex items-start justify-between gap-4 p-4 border-b border-border bg-surface">
        <div>
          <Button variant="ghost" size="sm" onClick={props.onBack}>
            <Icon name="chevron-left" size={14} /> Uploads
          </Button>
          <h1 class="mt-2 mb-0 text-xl font-bold leading-[1.25]">{heading()}</h1>
          <p class="mt-1 mb-0 text-fg-secondary text-sm">
            Uploaded {new Date(props.entry.completedAt).toLocaleString()}
          </p>
        </div>
      </header>
      <div class="flex-1 min-h-0 overflow-auto p-4">
        <ContentFrame class="flex flex-col gap-4">
          <Show when={props.entry.year}>
            {(year) => (
              <div class="grid grid-cols-[repeat(auto-fit,minmax(220px,1fr))] gap-3 p-3 border border-border rounded-md bg-surface">
                <div class="min-w-0 flex flex-col gap-1">
                  <span class="text-fg-muted text-sm">Year</span>
                  <strong class="truncate text-sm">{year()}</strong>
                </div>
              </div>
            )}
          </Show>
          <section class="flex flex-col gap-2">
            <div class="flex items-center gap-2 text-fg-secondary">
              <h2 class="m-0 text-sm font-semibold uppercase tracking-[0.04em]">Tracker uploads</h2>
            </div>
            <div class="overflow-hidden border border-border rounded-md bg-surface">
              <For
                each={props.entry.submissions}
                fallback={<div class="p-4 text-fg-muted text-sm">No tracker links were saved.</div>}
              >
                {(submission) => (
                  <button
                    type="button"
                    class="w-full min-h-12 flex items-center gap-3 py-2 px-3 border-b border-border last:border-b-0 bg-transparent text-fg text-left transition-colors duration-120 ease-snappy enabled:hover:bg-hover disabled:cursor-default disabled:opacity-55"
                    disabled={!submission.url}
                    onClick={() => submission.url && void window.gravlax.shell.openExternal(submission.url)}
                  >
                    <span class="size-7 grid place-items-center shrink-0 rounded-sm bg-hover text-fg-secondary">
                      <TrackerIcon trackerId={submission.trackerId} size={20} />
                    </span>
                    <span class="min-w-0 flex-1 flex flex-col gap-px">
                      <span class="truncate text-sm font-medium">
                        {submissionFormatLabel(submission)}
                      </span>
                      <span class="truncate text-fg-muted text-xs capitalize">
                        {trackerLabel(submission.trackerId)}
                      </span>
                    </span>
                    <Show when={submission.url}>
                      <Icon name="external-link" size={14} />
                    </Show>
                  </button>
                )}
              </For>
            </div>
          </section>
        </ContentFrame>
      </div>
    </div>
  )
}

function submissionFormatLabel(submission: UploadedSubmissionSummary): string {
  const prefix = `${trackerLabel(submission.trackerId)} · `
  return submission.label.startsWith(prefix) ? submission.label.slice(prefix.length) : submission.label
}
