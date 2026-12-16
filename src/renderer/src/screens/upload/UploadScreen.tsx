import { Show, createEffect, createMemo, createSignal, onSettled, snapshot, untrack } from 'solid-js'
import type { Config } from '@shared/types/config'
import type {
  Artist,
  HealthResult,
  MetadataSelection,
  NotifyPayload,
  UploadFlowStateJSON,
  UploadTrackerId
} from '@shared/types'
import {
  FIELD_ARTISTS,
  DEFAULT_ARTIST_ROLE,
  METADATA_PROVIDER_KEEP_EXISTING
} from '@shared/types/upload'
import {
  applyArtistRenamesToTracks,
  artistNameKey,
  artistRenamesFromRows,
  editorTrackValue,
  editorValue,
  fieldEditable,
  formatArtists,
  hasNamedMainArtist,
  keepSeparatorArtists,
  normalizeArtistRole,
  pendingSeparatorArtists,
  setFieldEditorValue,
  setTrackFieldEditorValue,
  sortArtists,
  type ArtistEditRow
} from '@shared/tags/editor'
import { invalidReleaseDateFields } from '@shared/tags/dates'
import { missingRequiredTags } from '@shared/tags/requiredTags'
import { lossyMasterMissingSpectral } from '@shared/upload/lossyReport'
import {
  UPLOAD_STEPS,
  adjacentStepIndex,
  canNavigateToStep,
  isTranscodeBusy
} from '@shared/upload/stepGating'
import { evaluateStepNavigation } from '@shared/upload/workflow'
import { Button, ContentFrame, Icon, Modal, ProgressBar, Spinner } from '../../ui'
import { basename } from './pathUtil'
import { Lightbox } from './Lightbox'
import { Stepper } from './Stepper'
import type { ArtistEditAction } from './ArtistsEditor'
import { FileChecksStep } from './steps/FileChecksStep'
import { MetadataStep } from './steps/MetadataStep'
import { SeedStep } from './steps/SeedStep'
import { SpectralsStep } from './steps/SpectralsStep'
import { TagsStep } from './steps/TagsStep'
import { TranscodeStep } from './steps/TranscodeStep'
import { UploadStep, UploadSubmitAction } from './steps/UploadStep'

function sameMetadataSelection(
  current: MetadataSelection | null | undefined,
  next: MetadataSelection
): boolean {
  if (!current) return false
  return (
    current.provider === next.provider &&
    (current.releaseId ?? '') === (next.releaseId ?? '') &&
    (current.url ?? '') === (next.url ?? '')
  )
}

export function UploadScreen(props: {
  state: UploadFlowStateJSON
  stateEvent: UploadFlowStateJSON
  config: Config
  health: HealthResult | null
  healthLoading: boolean
  onExit: () => void
  onOpenTrackerSettings: (id: UploadTrackerId) => void
  onNotify?: (payload: NotifyPayload) => void
}) {
  const [spectrals, setSpectrals] = createSignal<
    Array<{ full: string; zoom: string; index: number; filename: string }>
  >([])
  const [lightboxIndex, setLightboxIndex] = createSignal<number | null>(null)
  const [editingField, setEditingField] = createSignal<string | null>(null)
  const [editingTrackIndex, setEditingTrackIndex] = createSignal<number | null>(null)
  const [editValue, setEditValue] = createSignal('')
  const [editArtistRows, setEditArtistRows] = createSignal<ArtistEditRow[]>([])
  const editArtists = (): Artist[] => editArtistRows().map((row) => row.artist)
  const [pendingMetadataSelection, setPendingMetadataSelection] =
    createSignal<MetadataSelection | null>(null)
  const [pendingWriteStep, setPendingWriteStep] = createSignal<number | null>(null)
  const [submitRequestActive, setSubmitRequestActive] = createSignal(false)
  const [submitErrorAwaited, setSubmitErrorAwaited] = createSignal<string | null>(null)
  let eventAtSubmit = untrack(() => props.stateEvent)

  const stepIndex = () => props.state.currentStep
  const stepId = () => UPLOAD_STEPS[stepIndex()]?.id
  const tagsStepIndex = UPLOAD_STEPS.findIndex((step) => step.id === 'tags')
  const keepExistingTags = (): boolean =>
    props.state.metadata.selected?.provider === METADATA_PROVIDER_KEEP_EXISTING
  const noFileChangesSelected = (): boolean =>
    keepExistingTags() &&
    !props.state.files.apply.renameReleaseFolder &&
    !props.state.files.apply.renameTrackFiles &&
    !props.state.files.apply.stripEmbeddedCoverArt
  const fileChangeAction = (): string => {
    const changes = [
      keepExistingTags() ? '' : 'write tags',
      props.state.files.apply.renameReleaseFolder ? 'rename the release folder' : '',
      props.state.files.apply.renameTrackFiles ? 'rename FLAC tracks' : '',
      props.state.files.apply.stripEmbeddedCoverArt ? 'strip embedded cover art' : ''
    ].filter(Boolean)
    if (changes.length === 1) return changes[0]!
    return `${changes.slice(0, -1).join(', ')} and ${changes.at(-1)}`
  }
  const uploadSubmissions = () => props.state.upload.submissions ?? []
  const uploadedCount = () =>
    uploadSubmissions().filter((submission) => submission.status === 'done').length
  const uploadPreparing = () =>
    submitRequestActive() &&
    props.state.upload.phase !== 'submitting' &&
    props.state.upload.phase !== 'done'
  const uploadProgressVisible = () =>
    stepId() === 'upload' &&
    (submitRequestActive() ||
      uploadSubmissions().length > 0 ||
      props.state.upload.phase === 'submitting' ||
      props.state.upload.phase === 'done' ||
      props.state.upload.phase === 'failed')
  const uploadProgressTitle = () => {
    if (uploadPreparing()) return 'Preparing uploads'
    if (props.state.upload.phase === 'done') return 'Uploads complete'
    if (props.state.upload.phase === 'failed') return 'Upload needs attention'
    if (props.state.upload.phase === 'submitting') return 'Uploading'
    return 'Uploads'
  }
  const uploadProgressSummary = () => {
    if (uploadPreparing()) return 'Running final checks and preparing images…'
    if (uploadSubmissions().length > 0) {
      return `${uploadedCount()} of ${uploadSubmissions().length} uploaded`
    }
    if (props.state.upload.error) return 'The upload did not start.'
    return 'No uploads have started.'
  }

  createEffect(
    () => {
      const error = submitErrorAwaited()
      // The IPC reply can arrive before the throttled state event. Keep the busy
      // UI in place until the matching failure reaches the renderer.
      return Boolean(
        error &&
          props.stateEvent !== eventAtSubmit &&
          props.state.upload.error === error
      )
    },
    (matched) => {
      if (!matched) return
      setSubmitErrorAwaited(null)
      setSubmitRequestActive(false)
    }
  )

  const title = createMemo(() =>
    props.state.draft.sourcePath ? basename(props.state.draft.sourcePath) : 'Uploader'
  )

  const lightboxImages = createMemo(() =>
    spectrals().flatMap((pair) => [
      { src: pair.full, label: pair.filename },
      { src: pair.zoom, label: `${pair.filename} (zoom)` }
    ])
  )

  const navigateToStep = (index: number): void => {
    const navigation = evaluateStepNavigation(props.stateEvent, index)
    if (!navigation.ok) {
      props.onNotify?.({ level: 'error', message: navigation.error })
      return
    }
    void window.gravlax.upload.setCurrentStep(index).then((result) => {
      if (!result.ok) {
        if (result.needsConfirmation) setPendingWriteStep(index)
        else if (result.error) props.onNotify?.({ level: 'error', message: result.error })
      }
    })
  }

  const submitUpload = (): void => {
    if (submitRequestActive()) return
    eventAtSubmit = props.stateEvent
    setSubmitErrorAwaited(null)
    setSubmitRequestActive(true)
    void window.gravlax.upload.submitUpload().then(
      (result) => {
        if (result.ok) setSubmitRequestActive(false)
        else setSubmitErrorAwaited(result.error)
      },
      () => {
        setSubmitErrorAwaited(null)
        setSubmitRequestActive(false)
      }
    )
  }

  const selectMetadataAndOpenTags = (selection: MetadataSelection): void => {
    void window.gravlax.upload.selectMetadataMatch(snapshot(selection)).then(() => {
      if (tagsStepIndex >= 0) navigateToStep(tagsStepIndex)
    })
  }

  const requestMetadataSelection = (selection: MetadataSelection): void => {
    if (sameMetadataSelection(props.state.metadata.selected, selection)) {
      if (selection.provider === METADATA_PROVIDER_KEEP_EXISTING) {
        void Promise.all([
          window.gravlax.upload.setRenameReleaseFolder(false),
          window.gravlax.upload.setRenameTrackFiles(false),
          window.gravlax.upload.setStripEmbeddedCoverArt(false)
        ]).then(() => {
          if (tagsStepIndex >= 0) navigateToStep(tagsStepIndex)
        })
      } else if (tagsStepIndex >= 0) {
        navigateToStep(tagsStepIndex)
      }
      return
    }
    if (props.state.tags.proposedDirty) {
      setPendingMetadataSelection(selection)
      return
    }
    selectMetadataAndOpenTags(selection)
  }

  const startFieldEdit = (field: string, trackIndex?: number): void => {
    if (trackIndex == null && !fieldEditable(field)) return
    setEditingField(field)
    setEditingTrackIndex(trackIndex ?? null)
    if (field === FIELD_ARTISTS) {
      const artists =
        trackIndex == null
          ? (props.state.tags.proposed?.artists ?? [])
          : (props.state.tags.proposed?.tracks?.[trackIndex]?.artists ?? [])
      setEditArtistRows(
        artists.length > 0
          ? sortArtists(artists).map((artist) => ({
              artist: {
                name: artist.name ?? '',
                role: normalizeArtistRole(artist.role ?? '')
              },
              sourceName: artist.name ?? ''
            }))
          : [{ artist: { name: '', role: DEFAULT_ARTIST_ROLE }, sourceName: null }]
      )
      return
    }
    if (trackIndex == null) {
      setEditValue(editorValue(props.state.tags.proposed ?? {}, field))
      return
    }
    setEditValue(editorTrackValue(props.state.tags.proposed?.tracks?.[trackIndex], field))
  }

  const cancelFieldEdit = (): void => {
    setEditingField(null)
    setEditingTrackIndex(null)
  }

  const editArtist = (action: ArtistEditAction): void => {
    setEditArtistRows((rows) => {
      switch (action.type) {
        case 'name': {
          const current = rows[action.index]
          if (!current) return rows
          const sourceKey = artistNameKey(current.sourceName ?? '')
          return rows.map((row, index) => {
            const sameArtist =
              sourceKey !== '' && artistNameKey(row.sourceName ?? '') === sourceKey
            if (index !== action.index && !sameArtist) return row
            return { ...row, artist: { ...row.artist, name: action.name } }
          })
        }
        case 'role': {
          const current = rows[action.index]
          if (!current) return rows
          return rows.map((row, index) =>
            index === action.index
              ? { ...row, artist: { ...row.artist, role: action.role } }
              : row
          )
        }
        case 'remove':
          return rows[action.index]
            ? rows.filter((_, index) => index !== action.index)
            : rows
        case 'add':
          return [
            ...rows,
            { artist: { name: '', role: DEFAULT_ARTIST_ROLE }, sourceName: null }
          ]
      }
    })
  }

  const commitFieldEdit = (explicitValue?: string): void => {
    const field = editingField()
    if (!field) return
    if (field === FIELD_ARTISTS && !hasNamedMainArtist(editArtists())) return
    const trackIndex = editingTrackIndex()
    const value = field === FIELD_ARTISTS
      ? formatArtists(sortArtists(editArtists())).join('\n')
      : (explicitValue ?? editValue())
    const proposed = snapshot(props.state.tags.proposed ?? {})
    let next =
      trackIndex == null
        ? setFieldEditorValue(proposed, field, value)
        : setTrackFieldEditorValue(proposed, trackIndex, field, value)
    if (field === FIELD_ARTISTS) {
      if (trackIndex == null) {
        next.artists = keepSeparatorArtists(next.artists ?? [])
        next = applyArtistRenamesToTracks(next, artistRenamesFromRows(editArtistRows()))
      } else if (next.tracks?.[trackIndex]) {
        const track = next.tracks[trackIndex]
        next.tracks[trackIndex] = {
          ...track,
          artists: keepSeparatorArtists(track.artists ?? [])
        }
      }
    }
    void window.gravlax.upload.updateTagsProposed(next)
    setEditingField(null)
    setEditingTrackIndex(null)
  }

  const focusFieldEditor = (el: HTMLInputElement | HTMLTextAreaElement): void => {
    queueMicrotask(() => {
      el.focus()
      el.select()
    })
  }

  const transcodeHardBlocked = (): boolean =>
    (props.state.transcode?.inspection?.blockers ?? []).some(
      (b) => b.kind === 'lossy' || b.kind === 'empty'
    )

  const fileChecksTask = () => props.state.background.tasks.find((t) => t.id === 'file-checks')
  const fileChecksBusy = (): boolean => {
    const status = fileChecksTask()?.status
    return status === 'running' || status === 'queued'
  }

  const actionLabel = (): { back: string; mid: string; continue: string; midVariant: 'secondary' | 'danger' } => {
    const id = stepId()
    if (id === 'file-checks') {
      if (!fileChecksTask()) {
        return { back: 'Back', mid: '', continue: 'Continue', midVariant: 'secondary' }
      }
      return {
        back: 'Back',
        mid: fileChecksTask()?.status === 'failed' ? 'Retry' : 'Re-check',
        continue: 'Continue',
        midVariant: 'secondary'
      }
    }
    if (id === 'spectrals')
      return { back: 'Back', mid: 'Regenerate', continue: 'Continue', midVariant: 'secondary' }
    if (id === 'metadata')
      return { back: 'Back', mid: 'Refresh', continue: 'Continue', midVariant: 'secondary' }
    if (id === 'tags')
      return {
        back: 'Back',
        mid: 'Discard edits & reload',
        continue: props.state.files.apply.phase === 'applying'
          ? 'Applying…'
          : props.state.files.apply.phase === 'restoring'
            ? 'Restoring…'
            : props.state.files.apply.phase === 'applied' || noFileChangesSelected()
              ? 'Continue'
              : 'Apply & continue',
        midVariant: 'danger'
      }
    if (id === 'transcode') {
      const phase = props.state.transcode?.phase
      if (phase === 'running')
        return { back: 'Back', mid: '', continue: 'Continue', midVariant: 'secondary' }
      if (phase === 'ready' || phase === 'done' || phase === 'failed') {
        const selected = props.state.transcode?.selectedOptionIds?.length ?? 0
        return {
          back: 'Back',
          mid: selected > 0 ? 'Generate' : 'Refresh',
          continue: 'Continue',
          midVariant: 'secondary'
        }
      }
      return { back: 'Back', mid: 'Refresh', continue: 'Continue', midVariant: 'secondary' }
    }
    if (id === 'seed')
      return { back: 'Back', mid: '', continue: 'Finish', midVariant: 'secondary' }
    return { back: 'Back', mid: '', continue: 'Continue', midVariant: 'secondary' }
  }

  const runMidAction = (): void => {
    const id = stepId()
    if (id === 'file-checks') void window.gravlax.upload.refreshFileChecks()
    if (id === 'spectrals') void window.gravlax.upload.regenerateSpectrals()
    if (id === 'metadata') void window.gravlax.upload.refreshMetadata()
    if (id === 'tags') {
      cancelFieldEdit()
      void window.gravlax.upload.refreshTags()
    }
    if (id === 'transcode') {
      if (actionLabel().mid === 'Generate') {
        void window.gravlax.upload.runTranscode()
      } else {
        void window.gravlax.upload.refreshTranscode()
      }
    }
  }

  onSettled(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (lightboxIndex() !== null) return
      if (editingField() && event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        cancelFieldEdit()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  })

  // Selection updates must not reload and replace the gallery's checkboxes.
  const spectralWorkspacePath = createMemo(() => props.state.draft.workspacePath)
  const spectralTaskStatus = createMemo(
    () => props.state.background.tasks.find((t) => t.id === 'spectrals')?.status
  )
  createEffect(
    () => ({ workspacePath: spectralWorkspacePath(), spectralsStatus: spectralTaskStatus() }),
    ({ workspacePath, spectralsStatus }) => {
      if (workspacePath && (spectralsStatus === 'succeeded' || spectralsStatus === undefined)) {
        void window.gravlax.upload.listSpectrals().then(setSpectrals)
      } else if (!workspacePath) {
        setSpectrals([])
      }
    }
  )

  createEffect(
    () => stepId() !== 'tags' && Boolean(editingField()),
    (leftTagsWhileEditing) => {
      if (leftTagsWhileEditing) cancelFieldEdit()
    }
  )

  return (
    <div class="flex flex-col flex-1 min-h-0">
      <header class="py-3 px-4 border-b border-border bg-surface">
        <div class="font-bold mb-2">{title()}</div>
        <Stepper
          state={props.stateEvent}
          skipTranscode={props.config.workflow.skipTranscode}
          onNavigate={navigateToStep}
        />
      </header>

      <div class="flex-1 overflow-auto p-4">
        <ContentFrame>
          <Show when={stepId() === 'file-checks'}>
            <FileChecksStep state={props.state} />
          </Show>
          <Show when={stepId() === 'spectrals'}>
            <SpectralsStep
              state={props.state}
              spectrals={spectrals()}
              onOpenLightbox={setLightboxIndex}
            />
          </Show>
          <Show when={stepId() === 'metadata'}>
            <MetadataStep state={props.state} onSelect={requestMetadataSelection} />
          </Show>
          <Show when={stepId() === 'tags'}>
            <TagsStep
              state={props.state}
              config={props.config}
              editingField={editingField()}
              editingTrackIndex={editingTrackIndex()}
              editValue={editValue()}
              editArtists={editArtists()}
              onStartEdit={startFieldEdit}
              onCancelEdit={cancelFieldEdit}
              onCommitEdit={commitFieldEdit}
              onEditValueChange={setEditValue}
              onEditArtist={editArtist}
              focusFieldEditor={focusFieldEditor}
              onReload={() => {
                cancelFieldEdit()
                void window.gravlax.upload.refreshTags()
              }}
            />
          </Show>
          <Show when={stepId() === 'transcode'}>
            <TranscodeStep state={props.state} />
          </Show>
          <Show when={stepId() === 'upload'}>
            <UploadStep
              state={props.state}
              config={props.config}
              health={props.health}
              healthLoading={props.healthLoading}
              onOpenTrackerSettings={props.onOpenTrackerSettings}
            />
          </Show>
          <Show when={stepId() === 'seed'}>
            <SeedStep
              state={props.state}
              config={props.config}
              onRetry={() => void window.gravlax.upload.startSeed()}
            />
          </Show>
        </ContentFrame>
      </div>

      <Show when={
        stepId() === 'tags' &&
        (props.state.files.apply.phase === 'applying' || props.state.files.apply.phase === 'restoring') &&
        (props.state.files.apply.progressTotal ?? 0) > 0
      }>
        <div
          class="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 py-2 px-4 border-t border-border bg-raised"
          role="status"
          aria-live="polite"
        >
          <div class="flex items-center gap-2 min-w-0 text-fg-muted text-sm wrap-anywhere">
            <strong class="text-fg">
              {props.state.files.apply.phase === 'restoring'
                ? 'Restoring original files'
                : `Applying: ${fileChangeAction()}`}
            </strong>
            <Show when={props.state.files.apply.progressLabel}>
              {(label) => <span> — {label()}</span>}
            </Show>
          </div>
          <span class="text-fg-muted text-sm tabular-nums">
            {props.state.files.apply.progressCurrent ?? 0}/{props.state.files.apply.progressTotal}
          </span>
          <ProgressBar
            class="col-span-full"
            value={props.state.files.apply.progressCurrent ?? 0}
            max={props.state.files.apply.progressTotal}
            tone="accent"
            label="File change progress"
          />
        </div>
      </Show>

      <Show when={uploadProgressVisible()}>
        <div
          class="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 py-2 px-4 border-t border-border bg-raised"
          role="status"
          aria-live="polite"
        >
          <div class="flex items-center gap-2 min-w-0 text-fg-muted text-sm wrap-anywhere">
            <Show when={submitRequestActive() || props.state.upload.phase === 'submitting'}>
              <Spinner size="sm" />
            </Show>
            <strong class="text-fg">{uploadProgressTitle()}</strong>
            <span> — {uploadProgressSummary()}</span>
          </div>
          <Show when={uploadSubmissions().length > 0}>
            <span class="text-fg-muted text-sm tabular-nums">
              {uploadedCount()}/{uploadSubmissions().length}
            </span>
            <ProgressBar
              class="col-span-full"
              value={uploadedCount()}
              max={uploadSubmissions().length}
              tone={props.state.upload.phase === 'done' ? 'success' : 'accent'}
              label="Overall upload progress"
            />
          </Show>
        </div>
      </Show>

      <footer class="flex items-center gap-2 py-3 px-4 border-t border-border bg-surface">
        <Button
          variant="ghost"
          disabled={
            props.state.files.apply.phase === 'applying' ||
            props.state.files.apply.phase === 'restoring'
          }
          onClick={() => {
            if (stepIndex() === 0) props.onExit()
            else navigateToStep(adjacentStepIndex(props.state, -1, props.config.workflow.skipTranscode))
          }}
        >
          {actionLabel().back}
        </Button>
        <div class="flex-1" />
        <Show when={actionLabel().mid}>
          <Button
            variant={actionLabel().midVariant}
            disabled={
            props.state.files.apply.phase === 'applying' ||
            props.state.files.apply.phase === 'restoring' ||
            (stepId() === 'file-checks' && fileChecksBusy()) ||
            (stepId() === 'transcode' &&
              (isTranscodeBusy(props.state.transcode) ||
                (actionLabel().mid === 'Generate' && transcodeHardBlocked())))
          }
            onClick={runMidAction}
          >
            <Show when={stepId() === 'spectrals'}>
              <Icon name="refresh-cw" size={14} />
            </Show>
            {actionLabel().mid}
          </Button>
        </Show>
        <Show
          when={stepId() === 'upload'}
          fallback={
            <Button
              variant="primary"
              loading={stepId() === 'tags' && (props.state.files.apply.phase === 'applying' || props.state.files.apply.phase === 'restoring')}
              disabled={
                (stepId() === 'seed' && props.state.seed.phase !== 'done') ||
                (stepId() !== 'seed' &&
                  !canNavigateToStep(
                    adjacentStepIndex(props.state, 1, props.config.workflow.skipTranscode),
                    props.stateEvent
                  )) ||
                (stepId() === 'spectrals' && lossyMasterMissingSpectral(props.state.draft)) ||
                (stepId() === 'metadata' && !props.state.metadata.selected) ||
                (stepId() === 'transcode' && props.state.transcode?.phase === 'inspecting') ||
                (stepId() === 'tags' &&
                  (props.state.tags.releaseStatus === 'loading' ||
                    props.state.files.apply.phase === 'applying' ||
                    props.state.files.apply.phase === 'restoring' ||
                    pendingSeparatorArtists(props.state.tags.proposed).length > 0 ||
                    missingRequiredTags(props.state.tags.proposed).length > 0 ||
                    invalidReleaseDateFields(
                      props.state.tags.proposed?.groupYear,
                      props.state.tags.proposed?.year
                    ).length > 0))
              }
              onClick={() => {
                if (stepId() === 'seed') {
                  void window.gravlax.upload.finish().then((result) => {
                    if (result.ok) props.onExit()
                  })
                  return
                }
                navigateToStep(adjacentStepIndex(props.state, 1, props.config.workflow.skipTranscode))
              }}
            >
              {actionLabel().continue}
              <Icon name={stepId() === 'seed' ? 'check' : 'chevron-right'} size={14} />
            </Button>
          }
        >
          <UploadSubmitAction
            state={props.state}
            config={props.config}
            health={props.health}
            healthLoading={props.healthLoading}
            submitRequestActive={submitRequestActive()}
            onSubmit={submitUpload}
          />
        </Show>
      </footer>

      <Show when={lightboxIndex() !== null}>
        <Lightbox
          images={lightboxImages()}
          index={lightboxIndex()!}
          onClose={() => setLightboxIndex(null)}
          onChangeIndex={setLightboxIndex}
        />
      </Show>

      <Show when={pendingMetadataSelection()}>
        <Modal
          title="Selecting another release will discard your tag edits. Continue?"
          options={['Discard edits', 'Cancel']}
          defaultIndex={1}
          onChoose={(index) => {
            const next = pendingMetadataSelection()
            setPendingMetadataSelection(null)
            if (index === 0 && next) {
              selectMetadataAndOpenTags(next)
            }
          }}
        />
      </Show>

      <Show when={pendingWriteStep() !== null}>
        <Modal
          title={`Apply on disk: ${fileChangeAction()}?`}
          options={['Apply & continue', 'Cancel']}
          defaultIndex={1}
          onChoose={(index) => {
            const target = pendingWriteStep()
            setPendingWriteStep(null)
            if (index === 0 && target !== null) {
              void window.gravlax.upload.setCurrentStepConfirmed(target)
            }
          }}
        />
      </Show>
    </div>
  )
}
