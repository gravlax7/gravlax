import {
  For,
  Show,
  createEffect,
  createMemo,
  createSignal,
  omit,
  onCleanup,
  onSettled,
  snapshot
} from 'solid-js'
import type { JSX } from '@solidjs/web'
import type { Config } from '@shared/types/config'
import type {
  HealthResult,
  UploadFormatPayload,
  UploadSubmission,
  UploadTrackerId,
  UploadFlowStateJSON,
  Artist,
  UploadArtist
} from '@shared/types'
import { enabledTrackerOptions } from '@shared/config/trackers'
import { UPLOAD_TRACKER_IDS } from '@shared/trackers'
import { formatByteSize } from '@shared/format'
import { DEFAULT_ARTIST_ROLE } from '@shared/types/upload'
import {
  Badge,
  Button,
  Callout,
  Card,
  Field,
  Icon,
  Input,
  Modal,
  Section,
  Select,
  Spinner,
  Textarea,
  Toggle,
  type BadgeTone
} from '../../../ui'
import { blurOnEnter } from '../../../keybinds'
import { TrackerIcon, trackerLabel } from '../../../components/TrackerIcon'
import { ArtistsEditor, type ArtistEditAction } from '../ArtistsEditor'
import { spectralUrl } from '../pathUtil'
import { createFocusBuffer } from '../focusBuffer'
import { GroupSuggestions } from '../GroupSuggestions'
import { SubmissionLinks } from '../SubmissionLinks'
import { createBbcodePreviewBatcher } from '@shared/upload/bbcodePreviewBatcher'
import { createBbcodePreview } from '@shared/upload/bbcodePreview'
import {
  addLossySource,
  buildLossyMasterComment,
  lossyReportLabel,
  lossyReportPhrase,
  validateLossyMasterReport
} from '@shared/upload/lossyReport'
import { anySelectedTrackerHasGroupId } from '@shared/upload/groupIds'
import { mixedWebTrackerGuidance } from '@shared/upload/mixedAudio'
import { validateMqaEditionTitle } from '@shared/upload/fileChecks'
import {
  artistRoleToImportance,
  importanceToArtistRole
} from '@shared/upload/artists'
import { SPECTRAL_PLACEHOLDER, spectralDescriptionPreview } from '@shared/upload/spectralDescription'
import { normalizeTrackerTags } from '@shared/upload/trackerTags'
import {
  effectiveReleaseType,
  isOrpheusSplitEligible,
  STANDARD_RELEASE_TYPES
} from '@shared/upload/releaseTypes'
import {
  derivedFieldMismatchMessage,
  derivedUploadFieldsFromTags,
  parseYear,
  type DerivedUploadFieldKey
} from '@shared/upload/derivedFields'
import {
  pendingUploadTrackerIds,
  validateTrackerHealth,
  validatePreparedUploadFormats,
  validateUploadReport,
  validateUploadTargets
} from '@shared/upload/validation'

const previewBatchers = new Map<string, ReturnType<typeof createBbcodePreviewBatcher>>()

function requestBbcodePreview(trackerId: UploadTrackerId, key: string, source: string): Promise<string> {
  let batcher = previewBatchers.get(key)
  if (!batcher) {
    batcher = createBbcodePreviewBatcher((body) =>
      window.gravlax.upload.previewBbcode({ trackerId, source: body })
    )
    previewBatchers.set(key, batcher)
  }
  return batcher(source)
}

function displayOrEmpty(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '—'
  const text = String(value).trim()
  return text || '—'
}

function displayByteSize(value: number | null | undefined): string {
  return value == null ? '—' : formatByteSize(value)
}

function editorArtistsFromUpload(artists: UploadArtist[] | undefined): Artist[] {
  return (artists ?? []).map((artist) => ({
    name: artist.name,
    role: importanceToArtistRole(artist.importance)
  }))
}

function uploadArtistsFromEditor(artists: Artist[]): UploadArtist[] {
  return artists.map((artist) => ({
    name: artist.name ?? '',
    importance: artistRoleToImportance(artist.role)
  }))
}

function applyArtistEdit(artists: Artist[], action: ArtistEditAction): Artist[] {
  switch (action.type) {
    case 'name':
      return artists.map((artist, index) =>
        index === action.index ? { ...artist, name: action.name } : artist
      )
    case 'role':
      return artists.map((artist, index) =>
        index === action.index ? { ...artist, role: action.role } : artist
      )
    case 'remove':
      return artists.filter((_, index) => index !== action.index)
    case 'add':
      return [...artists, { name: '', role: DEFAULT_ARTIST_ROLE }]
  }
}

function BufferedInput(
  props: Omit<JSX.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'onInput' | 'onFocus' | 'onBlur'> & {
    value: string
    mono?: boolean
    onChange: (value: string) => void
    onBlur?: (value: string) => void
  }
) {
  const rest = omit(props, 'value', 'onChange', 'onBlur')
  const buffer = createFocusBuffer(() => props.value, (value) => props.onChange(value))
  return (
    <Input
      {...rest}
      value={buffer.value()}
      onFocus={(e) => buffer.focus(e.currentTarget.value)}
      onInput={(e) => buffer.input(e.currentTarget.value)}
      onBlur={(e) => {
        buffer.blur()
        props.onBlur?.(e.currentTarget.value)
      }}
    />
  )
}

function TagMismatchNote(props: { message: string | null }) {
  return (
    <Show when={props.message}>
      {(message) => (
        <div class="max-w-[62ch] text-warning text-sm leading-[1.4]">{message()}</div>
      )}
    </Show>
  )
}

function uploadBlockedReason(
  state: UploadFlowStateJSON,
  config: Config,
  health: HealthResult | null,
  healthLoading: boolean
): string | null {
  const localError =
    validatePreparedUploadFormats(state) ??
    validateUploadReport(state.upload) ??
    validateLossyMasterReport(state.draft) ??
    validateMqaEditionTitle(state.fileChecks, state.upload) ??
    validateUploadTargets(
      state.upload,
      config,
      pendingUploadTrackerIds(state.upload)
    )
  if (localError) return localError
  if (!health && healthLoading) return 'Waiting for tracker health checks to finish.'
  return validateTrackerHealth(health?.rows, pendingUploadTrackerIds(state.upload))
}

function BbcodeDescriptionField(props: {
  label: string
  description?: string
  value: string
  previewValue?: string
  previewReady: boolean
  previewTrackerId: UploadTrackerId | null
  previewKey: string
  previewWaiting: boolean
  rows: number
  badge?: 'groupId'
  onChange: (value: string) => void
}) {
  const [editing, setEditing] = createSignal(false)
  const buffer = createFocusBuffer(() => props.value, (value) => props.onChange(value))
  const [html, setHtml] = createSignal('')
  const [loading, setLoading] = createSignal(false)
  const [previewError, setPreviewError] = createSignal<string | null>(null)
  const previewSource = () => props.previewValue ?? props.value
  const onPreviewChange = (state: { html: string; loading: boolean; error: string | null }) => {
    setHtml(state.html)
    setLoading(state.loading)
    setPreviewError(state.error)
  }
  let preview = createBbcodePreview(() => Promise.resolve(''), onPreviewChange)
  let activeKey = ''

  createEffect(
    () => ({
      trackerId: props.previewTrackerId,
      key: props.previewKey,
      source: previewSource(),
      isEditing: editing(),
      ready: props.previewReady
    }),
    ({ trackerId, key, source, isEditing, ready }) => {
      if (key !== activeKey) {
        preview.dispose()
        activeKey = key
        setHtml('')
        setPreviewError(null)
        setLoading(false)
        preview = createBbcodePreview(
          (text) => trackerId
            ? requestBbcodePreview(trackerId, key, text)
            : Promise.reject(new Error('Select a destination to preview.')),
          onPreviewChange
        )
      }
      if (trackerId) preview.update(source, isEditing, ready)
    }
  )

  onCleanup(() => preview.dispose())

  return (
    <Field
      label={props.label}
      labelExtra={
        <Show when={props.badge === 'groupId'}>
          <Badge tone="warning">Ignored for destinations with a group ID</Badge>
        </Show>
      }
      headerRight={
        <Button variant="secondary" onClick={() => setEditing((v) => !v)}>
          {editing() ? 'Show preview' : 'Edit'}
        </Button>
      }
      class="col-span-full"
    >
      <Show when={props.description}>
        <div class="max-w-[62ch] text-fg-muted text-sm leading-[1.4]">{props.description}</div>
      </Show>
      <Show
        when={editing()}
        fallback={
          <Show
            when={props.previewTrackerId}
            fallback={
              <div class="flex items-center gap-2 min-h-16 p-3 text-fg-muted">
                {props.previewWaiting ? 'Waiting for tracker health checks…' : 'Select a destination to preview.'}
              </div>
            }
          >
            <Show
              when={!loading()}
              fallback={
                <div class="flex items-center gap-2 min-h-16 p-3 text-fg-muted" aria-live="polite">
                  <Spinner size="sm" />
                  <span>Loading preview…</span>
                </div>
              }
            >
              <Show
                when={!previewError()}
                fallback={
                  <Callout tone="warning">
                    <div class="flex flex-1 items-center justify-between gap-3">
                      <span>{previewError()}</span>
                      <Button variant="secondary" onClick={() => preview.retry(previewSource())}>
                        Retry
                      </Button>
                    </div>
                  </Callout>
                }
              >
                <div class="font-mono bbcode-preview" innerHTML={html()} />
              </Show>
            </Show>
          </Show>
        }
      >
        <Textarea
          mono
          class="resize-y min-h-32 leading-[1.4]"
          aria-label={props.label}
          rows={props.rows}
          value={buffer.value()}
          onFocus={(e) => buffer.focus(e.currentTarget.value)}
          onInput={(e) => buffer.input(e.currentTarget.value)}
          onBlur={buffer.blur}
        />
      </Show>
    </Field>
  )
}

function formatFromCoverSource(source: string): string {
  const lower = source.toLowerCase()
  if (lower.includes('.jpg') || lower.includes('.jpeg')) return 'JPEG'
  if (lower.includes('.png')) return 'PNG'
  if (lower.includes('.webp')) return 'WebP'
  if (lower.includes('.gif')) return 'GIF'
  try {
    const ext = new URL(source).pathname.split('.').pop()?.toLowerCase() ?? ''
    if (ext === 'jpg' || ext === 'jpeg') return 'JPEG'
    if (ext === 'png') return 'PNG'
    if (ext === 'webp') return 'WebP'
    if (ext === 'gif') return 'GIF'
  } catch {
    /* ignore */
  }
  return 'Image'
}

function CoverImageField(props: {
  value: string
  coverPath?: string
  onChange: (value: string) => void
}) {
  const trimmed = createMemo(() => props.value.trim())
  const localPath = createMemo(() => (props.coverPath ?? '').trim())
  const previewSrc = createMemo(() => {
    const local = localPath()
    if (local) return spectralUrl(local)
    const url = trimmed()
    return url
  })
  const hasCoverReady = createMemo(() => previewSrc().length > 0)
  const [editing, setEditing] = createSignal(false)
  const [dimensions, setDimensions] = createSignal<{ w: number; h: number } | null>(null)
  const [byteSize, setByteSize] = createSignal<number | null>(null)
  const [loadFailed, setLoadFailed] = createSignal(false)

  let hadCover = false
  createEffect(
    () => previewSrc(),
    (src) => {
      setDimensions(null)
      setByteSize(null)
      setLoadFailed(false)
      if (!src) {
        setEditing(false)
        hadCover = false
        return
      }
      if (!hadCover) setEditing(false)
      hadCover = true

      let stale = false
      const img = new Image()
      img.onload = () => {
        if (stale) return
        setDimensions({ w: img.naturalWidth, h: img.naturalHeight })
        setLoadFailed(false)
      }
      img.onerror = () => {
        if (stale) return
        setDimensions(null)
        setLoadFailed(true)
      }
      img.src = src

      void fetch(src)
        .then((res) => (res.ok ? res.blob() : null))
        .then((blob) => {
          if (stale || !blob) return
          setByteSize(blob.size)
        })
        .catch(() => {
          /* size is optional */
        })

      return () => {
        stale = true
      }
    }
  )

  const showPreview = createMemo(() => hasCoverReady() && !editing() && !loadFailed())
  const meta = createMemo(() => {
    const dims = dimensions()
    const format = formatFromCoverSource(localPath() || trimmed())
    const size = byteSize()
    const sizeText = size != null ? formatByteSize(size) : null
    const parts = [
      dims ? `${dims.w}×${dims.h}` : null,
      format,
      sizeText
    ].filter(Boolean)
    return parts.join(' · ')
  })

  const openCover = (): void => {
    const local = localPath()
    if (local) {
      void window.gravlax.shell.openPath(local)
      return
    }
    const url = trimmed()
    if (url) void window.gravlax.shell.openExternal(url)
  }

  return (
    <Field label="Cover image" class="col-span-full">
      <Show
        when={showPreview()}
        fallback={
          <div class="flex items-center gap-2 min-w-0">
            <BufferedInput
              mono
              class="flex-1"
              value={props.value}
              placeholder="https://"
              onChange={props.onChange}
              onKeyDown={(e) => {
                if (blurOnEnter(e)) setEditing(false)
              }}
            />
            <Show when={editing()}>
              <Button variant="secondary" size="sm" onClick={() => setEditing(false)}>
                Done
              </Button>
            </Show>
          </div>
        }
      >
        <div class="flex items-center gap-3 min-w-0">
          <button
            type="button"
            class="group block p-0 m-0 border-0 bg-transparent shrink-0 rounded-sm app-no-drag"
            onClick={openCover}
          >
            <img
              class="block size-[120px] object-contain border border-border rounded-sm bg-hover group-hover:border-border-strong"
              src={previewSrc()}
              alt="Cover"
            />
          </button>
          <div class="flex flex-col items-start gap-2 min-w-0">
            <div class="font-mono text-sm text-fg-secondary wrap-break-word">{meta()}</div>
            <Button variant="secondary" size="sm" onClick={() => setEditing(true)}>
              Edit cover URL
            </Button>
          </div>
        </div>
      </Show>
    </Field>
  )
}

function submissionTone(status: UploadSubmission['status']): BadgeTone {
  switch (status) {
    case 'done':
      return 'success'
    case 'failed':
      return 'error'
    case 'running':
      return 'accent'
    default:
      return 'neutral'
  }
}

function SubmissionRow(props: { submission: UploadSubmission; sourceMedia?: string }) {
  const sub = () => props.submission
  return (
    <div class="flex flex-col gap-1 p-3 border border-border rounded-sm bg-raised">
      <div class="flex items-center justify-between gap-3">
        <div class="flex items-center gap-2 min-w-0">
          <Show when={sub().status === 'running'}>
            <Spinner size="sm" />
          </Show>
          <span>{sub().label}</span>
        </div>
        <Badge tone={submissionTone(sub().status)}>{sub().status}</Badge>
      </div>

      <SubmissionLinks submission={sub()} sourceMedia={props.sourceMedia} />

      <Show when={sub().error}>
        {(error) => <div class="text-sm text-error wrap-anywhere">{error()}</div>}
      </Show>
    </div>
  )
}

export function UploadStep(props: {
  state: UploadFlowStateJSON
  config: Config
  health: HealthResult | null
  healthLoading: boolean
  onOpenTrackerSettings: (id: UploadTrackerId) => void
}) {
  const upload = () => props.state.upload
  const enabledTrackers = createMemo(() => enabledTrackerOptions(props.config))
  const healthProblem = (id: UploadTrackerId): { kind: 'failed' | 'waiting'; detail: string } | null => {
    const rows = props.health?.rows ?? []
    const relevant = rows.filter((row) => row.id === `trackers:${id}:api` || row.id === `trackers:${id}:session`)
    const failed = relevant.filter((row) => row.status === 'failing' || row.status === 'missing')
    if (failed.length) return {
      kind: 'failed',
      detail: failed.map((row) => `${row.id.endsWith(':api') ? 'API' : 'Session'} check failed: ${row.detail ?? row.status}`).join('; ')
    }
    if (relevant.length < 2 || relevant.some((row) => row.status !== 'available')) {
      return { kind: 'waiting', detail: 'Waiting for tracker health checks…' }
    }
    return null
  }
  // Prefer trackers in list order and wait for their checks rather than fall back to the next one.
  const previewCandidate = createMemo(() =>
    UPLOAD_TRACKER_IDS.find((id) =>
      (upload().selectedTrackerIds ?? []).includes(id) && healthProblem(id)?.kind !== 'failed'
    ) ?? null
  )
  const previewTrackerId = createMemo(() => {
    const id = previewCandidate()
    return id && !healthProblem(id) ? id : null
  })
  const previewKey = createMemo(() => {
    const id = previewTrackerId()
    return id ? JSON.stringify([id, props.health?.runId, props.config.trackers[id].siteUrl]) : ''
  })
  onCleanup(() => previewBatchers.clear())
  const previewWaiting = createMemo(() => previewCandidate() !== null && previewTrackerId() === null)
  const derivedFromTags = createMemo(() =>
    derivedUploadFieldsFromTags(props.state.tags.proposed, {
      useUpcAsCatNo: props.config.workflow.useUpcAsCatNo
    })
  )
  const mismatch = (key: DerivedUploadFieldKey): string | null =>
    derivedFieldMismatchMessage(key, upload(), derivedFromTags())
  const artistsForEditor = createMemo(() => {
    const artists = editorArtistsFromUpload(upload().artists)
    return artists.length > 0 ? artists : [{ name: '', role: DEFAULT_ARTIST_ROLE }]
  })

  onSettled(() => {
    void window.gravlax.upload.ensureUploadReport()
  })

  const patch = (next: Parameters<typeof window.gravlax.upload.updateUploadReport>[0]): void => {
    void window.gravlax.upload.updateUploadReport(snapshot(next))
  }

  const toggleTracker = (id: UploadTrackerId): void => {
    if (healthProblem(id)) return
    const current = new Set(upload().selectedTrackerIds ?? [])
    if (current.has(id)) current.delete(id)
    else current.add(id)
    patch({ selectedTrackerIds: [...current] })
  }

  const updateFormat = (index: number, next: Partial<UploadFormatPayload>): void => {
    const formats = (upload().formats ?? []).map((f, i) => (i === index ? { ...f, ...next } : f))
    patch({ formats })
  }

  const blockedReason = createMemo(
    () => uploadBlockedReason(props.state, props.config, props.health, props.healthLoading)
  )
  const submissions = createMemo(() => upload().submissions ?? [])
  const previewReady = () => (upload().formats ?? []).length > 0
  const lossyComment = () => props.state.draft.lossyComment
  const lossySourceSuggestion = () =>
    props.state.draft.sourceMedia === 'WEB' ? props.state.metadata.selected?.url?.trim() ?? '' : ''
  const setLossyComment = (comment: string) => void window.gravlax.upload.setLossyComment(comment)
  const showOrpheusSplit = createMemo(() => isOrpheusSplitEligible(upload()))
  const completed = createMemo(() => submissions().filter((s) => s.status === 'done'))
  const isRetry = createMemo(() => completed().length > 0 && upload().phase !== 'done')
  const detailsVisible = createMemo(() =>
    submissions().length > 0 || Boolean(upload().error)
  )
  const [workspaceOpenError, setWorkspaceOpenError] = createSignal('')
  const mixedGuidance = createMemo(() =>
    mixedWebTrackerGuidance(
      props.state.draft.sourceMedia,
      props.state.fileChecks.audio,
      upload().selectedTrackerIds ?? []
    )
  )

  const openWorkspace = async (): Promise<void> => {
    setWorkspaceOpenError('')
    try {
      await window.gravlax.shell.openPath(`${props.state.draft.workspacePath}/..`)
    } catch (error) {
      setWorkspaceOpenError(`Could not open workspace: ${String(error)}`)
    }
  }

  return (
    <Section title="Upload" description="Review what will be uploaded and where.">
      {/* TODO(v1.0.0): Remove this beta notice and its styles. */}
      <Callout tone="info" class="flex-wrap">
        <span class="flex-[1_1_20rem]">
          During beta, it's recommended you check files manually before uploading.
        </span>
        <Button
          variant="secondary"
          size="sm"
          disabled={!props.state.draft.workspacePath}
          onClick={() => void openWorkspace()}
        >
          <Icon name="folder" size={14} />
          Open Workspace
        </Button>
      </Callout>
      <Show when={workspaceOpenError()}>
        <Callout tone="error">{workspaceOpenError()}</Callout>
      </Show>

      <Show when={props.state.transcode?.phase === 'running'}>
        <Callout tone="info">Transcoding is still running in the background.</Callout>
      </Show>

      <Show when={detailsVisible()}>
        <Card class="flex flex-col gap-3 mb-4">
          <div class="flex items-center gap-2 font-semibold">Upload details</div>
          <Show when={submissions().length > 0}>
            <div class="flex flex-col gap-2">
              <For each={submissions()}>
                {(submission) => (
                  <SubmissionRow submission={submission} sourceMedia={props.state.draft.sourceMedia} />
                )}
              </For>
            </div>
          </Show>
          <Show when={upload().error}>
            {(error) => <Callout tone="error">{error()}</Callout>}
          </Show>
          <Show when={isRetry()}>
            <div class="text-sm text-fg-muted">
              Retrying sends only the uploads that have not succeeded.
            </div>
          </Show>
        </Card>
      </Show>

      <Card class="flex flex-col gap-3 mb-4">
        <div class="font-semibold">Destinations</div>
        <Show
          when={enabledTrackers().length > 0}
          fallback={
            <Callout tone="warning">
              No trackers enabled. Enable Redacted and/or Orpheus in Settings → Trackers.
            </Callout>
          }
        >
          <div class="grid grid-cols-1 gap-2">
            <For each={enabledTrackers()}>
              {(id) => {
                const selected = () => (upload().selectedTrackerIds ?? []).includes(id)
                return (
                  <Card
                    interactive={!healthProblem(id)}
                    selected={selected()}
                    class="flex flex-col items-stretch gap-2"
                    onClick={() => toggleTracker(id)}
                  >
                    <div class="flex items-center gap-3">
                      <TrackerIcon trackerId={id} size={20} />
                      <div class="flex-1 min-w-0 font-medium">{trackerLabel(id)}</div>
                      <Show when={selected() && healthProblem(id)?.kind !== 'failed'}>
                        <Icon name="check" size={16} class="text-accent shrink-0" />
                      </Show>
                    </div>
                    <Show when={healthProblem(id)}>
                      {(problem) => (
                        <div class="flex items-center flex-wrap gap-3 text-fg-secondary text-sm">
                          <span
                            class={[
                              'inline-flex items-center gap-2',
                              problem().kind === 'failed' && 'text-warning'
                            ]}
                          >
                            <Show when={problem().kind === 'failed'}>
                              <Icon name="alert-triangle" size={16} />
                            </Show>
                            <span>
                              {problem().kind === 'failed'
                                ? `${(upload().healthDeselectedTrackerIds ?? []).includes(id) ? 'Deselected' : 'Unavailable'} — ${problem().detail}`
                                : problem().detail}
                            </span>
                          </span>
                          <Show when={problem().kind === 'failed'}>
                            <Button
                              variant="secondary"
                              size="sm"
                              onClick={(event) => {
                                event.stopPropagation()
                                props.onOpenTrackerSettings(id)
                              }}
                            >
                              Go to Settings
                            </Button>
                          </Show>
                        </div>
                      )}
                    </Show>
                  </Card>
                )
              }}
            </For>
          </div>
        </Show>
      </Card>

      <Show when={mixedGuidance()}>
        {(guidance) => (
          <Callout tone="warning">
            <div class="grid gap-2">
              <strong>Mixed audio properties in this WEB release</strong>
              <div>{guidance()}</div>
            </div>
          </Callout>
        )}
      </Show>

      <GroupSuggestions
        state={props.state}
        config={props.config}
        eligibleTrackerIds={UPLOAD_TRACKER_IDS.filter((id) => !healthProblem(id))}
      />

      <Card class="flex flex-col gap-3 mb-4">
        <div class="font-semibold">Shared release fields</div>
        <div class="grid grid-cols-1 @xl:grid-cols-2 gap-3">
          <Field label="Artists" class="col-span-full">
            <ArtistsEditor
              artists={artistsForEditor()}
              autoFocus={false}
              onEdit={(action) =>
                patch({ artists: uploadArtistsFromEditor(applyArtistEdit(artistsForEditor(), action)) })
              }
            />
            <TagMismatchNote message={mismatch('artists')} />
          </Field>

          <Field label="Title">
            <BufferedInput
              mono
              value={upload().title ?? ''}
              onChange={(value) => patch({ title: value })}
              onKeyDown={blurOnEnter}
            />
            <TagMismatchNote message={mismatch('title')} />
          </Field>

          <Field label="Year">
            <BufferedInput
              mono
              inputmode="numeric"
              value={String(upload().year ?? '')}
              onChange={(value) => patch({ year: parseYear(value) })}
              onKeyDown={blurOnEnter}
            />
            <TagMismatchNote message={mismatch('year')} />
          </Field>

          <Field label="Release type">
            <Select
              value={upload().releaseType ?? ''}
              options={[...STANDARD_RELEASE_TYPES]}
              class="w-[min(100%,360px)]"
              onChange={(releaseType) => patch({ releaseType })}
            />
            <TagMismatchNote message={mismatch('releaseType')} />
          </Field>

          <Show when={showOrpheusSplit()}>
            <Field
              label="Orpheus release type"
              class="col-span-full p-3 border border-border rounded-sm bg-hover"
            >
              <Select
                value={upload().orpheusSplit ? 'split' : 'shared'}
                options={['shared', 'split']}
                labelFor={(value) =>
                  value === 'split'
                    ? 'Split'
                    : `Same as shared (${displayOrEmpty(upload().releaseType)})`
                }
                class="w-[min(100%,360px)]"
                onChange={(value) => patch({ orpheusSplit: value === 'split' })}
              />
              <div class="max-w-[62ch] text-fg-muted text-sm leading-[1.4]">
                Choose Split when each main artist contributes several tracks of new material or
                new performances.
              </div>
            </Field>
          </Show>

          <Field label="Media">
            <div class="font-mono min-h-8 py-1.5 px-2 border border-border rounded-sm bg-hover text-fg whitespace-pre-wrap wrap-break-word">
              {displayOrEmpty(upload().media)}
            </div>
          </Field>

          <Field
            label="Tags"
            labelExtra={
              <Show when={anySelectedTrackerHasGroupId(upload())}>
                <Badge tone="warning">Ignored for destinations with a group ID</Badge>
              </Show>
            }
          >
            <BufferedInput
              mono
              value={upload().tags ?? ''}
              placeholder="electronic, ambient"
              onChange={(value) => patch({ tags: value })}
              onKeyDown={blurOnEnter}
              onBlur={(value) => {
                const tags = normalizeTrackerTags(value)
                if (tags !== value) patch({ tags })
              }}
            />
          </Field>

          <CoverImageField
            value={upload().image ?? ''}
            coverPath={upload().coverPath}
            onChange={(image) => patch({ image })}
          />

          <Field label="Edition year">
            <BufferedInput
              mono
              inputmode="numeric"
              value={String(upload().remasterYear ?? '')}
              onChange={(value) => patch({ remasterYear: parseYear(value) })}
              onKeyDown={blurOnEnter}
            />
            <TagMismatchNote message={mismatch('remasterYear')} />
          </Field>

          <Field label="Edition title">
            <BufferedInput
              mono
              value={upload().remasterTitle ?? ''}
              onChange={(value) => patch({ remasterTitle: value })}
              onKeyDown={blurOnEnter}
            />
            <TagMismatchNote message={mismatch('remasterTitle')} />
          </Field>

          <Field label="Record label">
            <BufferedInput
              mono
              value={upload().remasterRecordLabel ?? ''}
              onChange={(value) => patch({ remasterRecordLabel: value })}
              onKeyDown={blurOnEnter}
            />
            <TagMismatchNote message={mismatch('remasterRecordLabel')} />
          </Field>

          <Field label="Catalogue number">
            <BufferedInput
              mono
              value={upload().remasterCatalogueNumber ?? ''}
              onChange={(value) => patch({ remasterCatalogueNumber: value })}
              onKeyDown={blurOnEnter}
            />
            <TagMismatchNote message={mismatch('remasterCatalogueNumber')} />
          </Field>

          <div class="col-span-full flex flex-wrap gap-4">
            <label class="flex items-center gap-2">
              <span>Scene</span>
              <Toggle on={Boolean(upload().scene)} onChange={(scene) => patch({ scene })} />
            </label>
            <label class="flex items-center gap-2">
              <span>Unknown release</span>
              <Toggle on={Boolean(upload().unknown)} onChange={(unknown) => patch({ unknown })} />
            </label>
          </div>

          <BbcodeDescriptionField
            label="Album description"
            previewReady={previewReady()}
            previewTrackerId={previewTrackerId()}
            previewKey={previewKey()}
            previewWaiting={previewWaiting()}
            value={upload().albumDesc ?? ''}
            rows={10}
            badge={anySelectedTrackerHasGroupId(upload()) ? 'groupId' : undefined}
            onChange={(albumDesc) => patch({ albumDesc })}
          />
        </div>
      </Card>

      <Show when={props.state.draft.lossyMaster}>
        <Card class="flex flex-col gap-4 mb-4">
          <div class="grid gap-1">
            <div class="font-semibold">
              {lossyReportLabel(props.state.draft.sourceMedia)} report
            </div>
            <div class="max-w-[62ch] text-fg-muted text-sm leading-[1.4]">
              Spectrals you selected for hosting are included in the report.
            </div>
          </div>
          <Callout tone="warning" class="flex-wrap gap-y-3 gap-x-4 text-sm">
            <div class="flex-[1_1_30rem] min-w-0">
              <div class="flex items-center gap-2 font-semibold">
                <Icon name="eye" size={16} class="shrink-0 text-warning" />
                <span>This report comment will be visible to other tracker members.</span>
              </div>
              <p class="mt-2 mb-0 text-fg-secondary leading-[1.6]">
                If your proof of purchase or borrowing contains personal information, file your{' '}
                {lossyReportPhrase(props.state.draft.sourceMedia)} report through the website and use
                the staff-only proof field. Do not include personal information here.
              </p>
            </div>
            <Button
              variant="warning"
              size="sm"
              class="shrink-0"
              disabled={upload().phase === 'submitting' || upload().phase === 'done'}
              onClick={() => void window.gravlax.upload.setLossyMaster(false)}
            >
              <Icon name="x" size={14} />
              Disable report
            </Button>
          </Callout>
          <Show when={lossySourceSuggestion()}>
            {(url) => (
              <Callout tone="warning">
                <div class="flex flex-col items-start gap-2 min-w-0">
                  <span>
                    Use this link only if it is where you obtained these files. If you used a
                    different source, enter that instead.
                  </span>
                  <span class="font-mono wrap-anywhere">{url()}</span>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={lossyComment().includes(url())}
                    onClick={() => setLossyComment(addLossySource(lossyComment(), url()))}
                  >
                    Add link as source
                  </Button>
                </div>
              </Callout>
            )}
          </Show>
          <BbcodeDescriptionField
            label="Report comment"
            description={`${props.state.draft.sourceMedia === 'CD'
              ? 'Describe where you obtained or borrowed the disc.'
              : 'Add where you obtained these files, ideally with a link to the release.'} You can include proof without personal information in this comment.`}
            previewReady={previewReady()}
            previewTrackerId={previewTrackerId()}
            previewKey={previewKey()}
            previewWaiting={previewWaiting()}
            value={lossyComment()}
            previewValue={buildLossyMasterComment({
              comment: lossyComment(),
              spectralBbcode: props.state.draft.spectralIds.length > 0
                ? upload().spectralBbcode || SPECTRAL_PLACEHOLDER
                : ''
            })}
            rows={5}
            onChange={setLossyComment}
          />
        </Card>
      </Show>

      <div class="flex items-center gap-2 mt-2 mb-3">
        <div class="font-semibold">Uploads</div>
        <Badge tone="info">
          {(upload().formats ?? []).length} format
          {(upload().formats ?? []).length === 1 ? '' : 's'}
        </Badge>
      </div>

      <Show
        when={(upload().formats ?? []).length > 0}
        fallback={<Callout tone="warning">No format payloads prepared yet.</Callout>}
      >
        <For each={upload().formats ?? []} keyed={false}>
          {(format, index) => (
            <Card class="flex flex-col gap-3 mb-3">
              <div class="flex flex-col gap-1">
                <strong>{format().label}</strong>
                <span class="font-mono text-sm text-fg-muted break-all">{format().folderPath}</span>
              </div>
              <div class="grid grid-cols-1 @xl:grid-cols-3 gap-3">
                <Field label="Format">
                  <div class="font-mono min-h-8 py-1.5 px-2 border border-border rounded-sm bg-hover text-fg whitespace-pre-wrap wrap-break-word">
                    {displayOrEmpty(format().format)}
                  </div>
                </Field>
                <Field label="Bitrate">
                  <div class="font-mono min-h-8 py-1.5 px-2 border border-border rounded-sm bg-hover text-fg whitespace-pre-wrap wrap-break-word">
                    {displayOrEmpty(format().bitrate)}
                  </div>
                </Field>
                <Field label="Torrent size">
                  <div class="font-mono min-h-8 py-1.5 px-2 border border-border rounded-sm bg-hover text-fg whitespace-pre-wrap wrap-break-word">
                    {displayByteSize(format().sizeBytes)}
                  </div>
                </Field>
                <Show when={format().logfileNames.length > 0}>
                  <Field label="Log files" class="col-span-full">
                    <div class="font-mono text-sm text-fg-muted break-all">
                      {format().logfileNames.join(', ')}
                    </div>
                  </Field>
                </Show>
                <BbcodeDescriptionField
                  label="Release description"
                  previewReady={previewReady()}
                  previewTrackerId={previewTrackerId()}
                  previewKey={previewKey()}
                  previewWaiting={previewWaiting()}
                  value={format().releaseDesc}
                  previewValue={spectralDescriptionPreview(
                    format().releaseDesc,
                    props.state.draft.spectralIds
                  )}
                  rows={8}
                  onChange={(releaseDesc) => updateFormat(index, { releaseDesc })}
                />
              </div>
            </Card>
          )}
        </For>
      </Show>

      <Show when={!upload().error && upload().phase !== 'done' && blockedReason()}>
        {(reason) => <Callout tone="warning">{reason()}</Callout>}
      </Show>
    </Section>
  )
}

export function UploadSubmitAction(props: {
  state: UploadFlowStateJSON
  config: Config
  health: HealthResult | null
  healthLoading: boolean
  submitRequestActive: boolean
  onSubmit: () => void
}) {
  const [confirming, setConfirming] = createSignal(false)
  const upload = () => props.state.upload
  const completed = createMemo(() =>
    (upload().submissions ?? []).filter((submission) => submission.status === 'done')
  )
  const isRetry = createMemo(() => completed().length > 0 && upload().phase !== 'done')
  const submitting = createMemo(() => upload().phase === 'submitting')
  const busy = createMemo(() => props.submitRequestActive || submitting())
  const blockedReason = createMemo(
    () => uploadBlockedReason(props.state, props.config, props.health, props.healthLoading)
  )
  const canSubmit = createMemo(
    () => upload().phase !== 'done' && !busy() && blockedReason() === null
  )

  const plannedUploads = createMemo(() =>
    (upload().selectedTrackerIds ?? []).flatMap((trackerId) =>
      (upload().formats ?? [])
        .filter(
          (format) =>
            !completed().some(
              (submission) =>
                submission.trackerId === trackerId && submission.formatId === format.id
            )
        )
        .map((format) => {
          const groupId = upload().groupIds?.[trackerId]
          const target =
            typeof groupId === 'number'
              ? `group ${groupId}`
              : `a new ${effectiveReleaseType(upload(), trackerId)} group`
          return `${trackerLabel(trackerId)} · ${format.label} → ${target}`
        })
    )
  )

  const startSubmit = (): void => {
    setConfirming(true)
  }

  return (
    <>
      <Button
        variant="primary"
        loading={busy() && upload().phase !== 'done'}
        disabled={!canSubmit()}
        onClick={startSubmit}
      >
        {submitButtonLabel(
          upload().phase,
          props.submitRequestActive,
          submitting(),
          isRetry()
        )}
      </Button>

      <Show when={confirming()}>
        <Modal
          title={isRetry() ? 'Retry failed uploads?' : 'Upload to the tracker?'}
          description={`This posts ${plannedUploads().length} torrent${
            plannedUploads().length === 1 ? '' : 's'
          } and cannot be undone from here:\n${plannedUploads().join('\n')}`}
          options={[isRetry() ? 'Retry failed' : 'Upload', 'Cancel']}
          defaultIndex={1}
          onChoose={(index) => {
            setConfirming(false)
            if (index === 0) props.onSubmit()
          }}
        />
      </Show>
    </>
  )
}

function submitButtonLabel(
  phase: string | undefined,
  requestActive: boolean,
  submitting: boolean,
  isRetry: boolean
): string {
  if (phase === 'done') return 'Uploaded'
  if (submitting) return 'Uploading…'
  if (requestActive) return 'Preparing…'
  return isRetry ? 'Retry failed' : 'Submit'
}
