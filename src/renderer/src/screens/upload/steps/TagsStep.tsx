import { For, Show, createMemo, deep, snapshot } from 'solid-js'
import type { Artist, Track, UploadFlowStateJSON } from '@shared/types'
import type { Config } from '@shared/types/config'
import {
  buildFilesRenamePlan,
  effectiveSourceEncoding,
  trackFileTemplateFor
} from '@shared/upload/naming'
import {
  FIELD_ARTISTS,
  FIELD_ORDER,
  FIELD_RELEASE_TYPE,
  METADATA_PROVIDER_KEEP_EXISTING,
  TRACK_FIELD_ORDER
} from '@shared/types/upload'
import { STANDARD_RELEASE_TYPES } from '@shared/upload/releaseTypes'
import { blurOnEnter } from '../../../keybinds'
import {
  displayTrackValueLines,
  displayValueLines,
  editorTrackValue,
  editorValue,
  artistCreditIsPending,
  fieldDisplayName,
  fieldEditable,
  fieldMultiline,
  isMultiDiscTracks,
  setFieldEditorValue,
  setTrackFieldEditorValue,
  textValueLinesEqual,
  trackHeading
} from '@shared/tags/editor'
import {
  Button,
  Callout,
  IconButton,
  Input,
  Select,
  Spinner,
  StatusDot,
  Textarea,
  Toggle,
  ariaBool
} from '../../../ui'
import { ArtistsEditor, type ArtistEditAction } from '../ArtistsEditor'
import { SeparatorArtistBanner } from '../SeparatorArtistBanner'
import { invalidReleaseDateFields } from '@shared/tags/dates'
import { sourceRestoreUnavailableMessage } from '@shared/upload/sourceRestore'
import { trackPositionMismatchNotice } from '@shared/tags/trackOrder'
import { missingRequiredTags } from '@shared/tags/requiredTags'

export function TagsStep(props: {
  state: UploadFlowStateJSON
  config: Config
  editingField: string | null
  editingTrackIndex: number | null
  editValue: string
  editArtists: Artist[]
  onStartEdit: (field: string, trackIndex?: number) => void
  onCancelEdit: () => void
  onCommitEdit: (value?: string) => void
  onEditValueChange: (value: string) => void
  onEditArtist: (action: ArtistEditAction) => void
  focusFieldEditor: (el: HTMLInputElement | HTMLTextAreaElement) => void
  onReload: () => void
}) {
  const keepExistingTags = (): boolean =>
    props.state.metadata.selected?.provider === METADATA_PROVIDER_KEEP_EXISTING
  const currentTracks = (): Track[] => props.state.tags.current?.tracks ?? []
  const proposedTracks = (): Track[] => props.state.tags.proposed?.tracks ?? []
  const trackCount = (): number => Math.max(currentTracks().length, proposedTracks().length)
  const positionNotice = () => trackPositionMismatchNotice(
    currentTracks(),
    props.state.tags.selected?.tracks ?? []
  )
  const multiDisc = (): boolean =>
    isMultiDiscTracks([...currentTracks(), ...proposedTracks()])
  // `deep` tracks one node per record instead of one per field read.
  const plan = createMemo(() => buildFilesRenamePlan({
    release: props.state.tags.proposed ? deep(props.state.tags.proposed) : {},
    files: deep(props.state.files),
    naming: props.config.naming,
    sourceMedia: props.state.draft.sourceMedia,
    encoding: effectiveSourceEncoding(
      props.state.transcode.inspection?.encoding,
      props.state.fileChecks?.audio?.highestBitDepth
    ),
    audio: props.state.fileChecks?.audio,
    writeTags: !keepExistingTags()
  }))
  const locked = (): boolean =>
    (props.state.upload.submissions ?? []).some((item) => item.status === 'done') ||
    props.state.upload.phase === 'submitting' || props.state.seed.phase !== 'idle'
  const busy = (): boolean =>
    props.state.files.apply.phase === 'applying' || props.state.files.apply.phase === 'restoring'
  const invalidDates = (): string[] =>
    invalidReleaseDateFields(
      props.state.tags.proposed?.groupYear,
      props.state.tags.proposed?.year
    )
  const missingTags = (): string[] => missingRequiredTags(props.state.tags.proposed)
  const payloadState = (id: string) =>
    (props.state.files.apply.payloadPaths ?? []).find((item) => item.id === id)
  const currentFolders = () =>
    (props.state.files.apply.payloadPaths ?? []).filter((item) => item.kind === 'directory')
  const pathErrors = (currentPath: string, targetPath: string): string[] =>
    plan().errors.filter((error) =>
      error.startsWith(`${currentPath}:`) || error.startsWith(`${targetPath}:`)
    )

  const revertField = (field: string): void => {
    const currentValue = editorValue(props.state.tags.current ?? {}, field)
    const next = setFieldEditorValue(props.state.tags.proposed ?? {}, field, currentValue)
    void window.gravlax.upload.updateTagsProposed(snapshot(next))
  }

  const revertTrackField = (trackIndex: number, field: string): void => {
    const currentValue = editorTrackValue(currentTracks()[trackIndex], field)
    const next = setTrackFieldEditorValue(
      props.state.tags.proposed ?? {},
      trackIndex,
      field,
      currentValue
    )
    void window.gravlax.upload.updateTagsProposed(snapshot(next))
  }

  const thClass = 'text-left py-2 px-3 border-b border-border text-sm font-semibold text-fg-secondary'
  const col1Width = () => (keepExistingTags() ? 'w-[220px]' : 'w-40')
  const col2Width = () => (keepExistingTags() ? 'w-auto' : 'w-[32%]')

  return (
    <div class="overflow-auto max-h-full flex flex-col gap-5">
      <div class="flex items-center justify-between gap-4 py-3 px-3.5 border border-border rounded-md bg-raised">
        <div class="flex items-center gap-2" role="status" aria-live="polite">
          <Show when={busy()}>
            <Spinner size="sm" />
          </Show>
          <div>
            <strong>Files on disk:</strong>{' '}
            {props.state.files.apply.phase === 'applying'
              ? 'applying selected changes…'
              : props.state.files.apply.phase === 'restoring'
                ? 'restoring original files…'
                : props.state.files.apply.phase === 'applied'
                  ? keepExistingTags() &&
                    (props.state.files.apply.changedFileCount ?? 0) === 0 &&
                    (props.state.files.apply.strippedPictureCount ?? 0) === 0
                    ? 'no file changes needed'
                    : `${keepExistingTags() ? 'tags kept' : 'tags applied'}, ${props.state.files.apply.changedFileCount ?? 0} renamed, ${props.state.files.apply.strippedPictureCount ?? 0} cover images stripped`
                  : props.state.files.apply.phase === 'failed'
                    ? props.state.files.apply.error
                  : props.state.files.apply.onDiskModified ? 'modified (new changes pending)' : 'original'}
            <Show when={
              props.state.files.original.restoreAvailable === false &&
              (props.state.files.apply.onDiskModified || props.state.files.apply.phase === 'failed')
            }>
              <div class="mt-1 text-fg-muted text-sm">
                Restore unavailable: {sourceRestoreUnavailableMessage(
                  props.state.files.original.restoreUnavailableReason ?? 'unknown'
                )}
              </div>
            </Show>
          </div>
        </div>
        <Button
          variant="secondary"
          size="sm"
          title={
            props.state.files.original.restoreAvailable === false
              ? sourceRestoreUnavailableMessage(props.state.files.original.restoreUnavailableReason ?? 'unknown')
              : undefined
          }
          disabled={
            busy() || locked() || props.state.files.original.restoreAvailable === false ||
            (!props.state.files.apply.onDiskModified && props.state.files.apply.phase !== 'failed')
          }
          onClick={() => void window.gravlax.upload.revertFiles()}
        >
          Restore original files
        </Button>
      </div>

      <Show when={props.state.tags.currentStatus === 'failed'}>
        <Callout tone="error" class="justify-between">
          <div>
            Could not read the tags in these FLAC files.
            <Show when={props.state.tags.currentError}>
              {(error) => <div class="mt-1 text-sm">{error()}</div>}
            </Show>
          </div>
          <Button variant="secondary" size="sm" onClick={props.onReload}>
            Retry
          </Button>
        </Callout>
      </Show>

      <Show when={props.state.tags.releaseStatus === 'loading'}>
        <Callout tone="info">
          <Spinner size="sm" /> Loading metadata for the selected release…
        </Callout>
      </Show>

      <Show when={props.state.tags.releaseStatus === 'failed'}>
        <Callout tone="error" class="justify-between">
          <div>
            Could not load metadata for the selected release.
            <Show when={props.state.tags.releaseError}>
              {(error) => <div class="mt-1 text-sm">{error()}</div>}
            </Show>
          </div>
          <Button variant="secondary" size="sm" onClick={props.onReload}>
            Retry
          </Button>
        </Callout>
      </Show>

      <Show when={props.state.tags.releaseStatus !== 'loading'}>
        <Show when={keepExistingTags()}>
          <Callout tone="info">
            Gravlax will use the tags read from these FLAC files and will not rewrite them.
          </Callout>
        </Show>
        <SeparatorArtistBanner
          release={props.state.tags.proposed}
          onResolve={(next) => {
            props.onCancelEdit()
            void window.gravlax.upload.updateTagsProposed(snapshot(next))
          }}
        />
        <Show when={invalidDates().length > 0}>
          <Callout tone="error">
            Original and edition release dates must be YYYY, YYYY-MM, or YYYY-MM-DD.
          </Callout>
        </Show>
        <Show when={missingTags().length > 0}>
          <Callout tone="error">
            <div>
              <For each={missingTags()}>{(error) => <div>{error}</div>}</For>
              <div>
                {keepExistingTags()
                  ? 'Fix these tags in the files and reload, or pick a metadata source.'
                  : 'Fill these in below.'}
              </div>
            </div>
          </Callout>
        </Show>
        <div class="overflow-visible">
          <table class="w-full border-collapse table-fixed">
            <thead class="bg-surface sticky top-0 z-[1]">
              <tr>
                <th class={[thClass, col1Width()]}>Field</th>
                <th class={[thClass, col2Width()]}>Current</th>
                <Show when={!keepExistingTags()}>
                  <th class={thClass}>Proposed</th>
                </Show>
              </tr>
            </thead>
            <tbody>
              <For each={[...FIELD_ORDER]}>
                {(field) => {
                  const current = (): string[] =>
                    displayValueLines(props.state.tags.current ?? {}, field)
                  const proposed = (): string[] =>
                    displayValueLines(props.state.tags.proposed ?? {}, field)
                  const changed = (): boolean =>
                    !keepExistingTags() && !textValueLinesEqual(current(), proposed())
                  const editing = (): boolean =>
                    props.editingTrackIndex == null && props.editingField === field
                  const separatorPending = (): boolean =>
                    !keepExistingTags() &&
                    field === FIELD_ARTISTS &&
                    (props.state.tags.proposed?.artists ?? []).some(artistCreditIsPending)
                  return (
                    <tr class={separatorPending() ? 'bg-hover' : undefined}>
                      <td class={['py-2 px-3 border-b border-border align-top font-medium', col1Width()]}>
                        <div class="flex items-center gap-2 min-w-0">
                          <span
                            class="inline-flex items-center justify-center size-2 shrink-0"
                            aria-hidden={ariaBool(!changed())}
                          >
                            <Show when={changed()}>
                              <StatusDot tone="accent" title="Changed" />
                            </Show>
                          </span>
                          {fieldDisplayName(field)}
                        </div>
                      </td>
                      <td
                        class={[
                          'py-2 px-3 border-b border-border align-top font-mono wrap-anywhere',
                          col2Width(),
                          changed() ? 'text-diff-removed' : 'text-fg-muted'
                        ]}
                      >
                        <TagsValueLines lines={current()} />
                      </td>
                      <Show when={!keepExistingTags()}>
                        <td class="py-2 px-3 border-b border-border align-top">
                          <div class="flex items-start gap-1 min-w-0">
                            <div class="flex-1 min-w-0">
                              <Show
                                when={editing()}
                                fallback={
                                  <span
                                    class={[
                                      'font-mono block min-h-[1.2em] cursor-text wrap-anywhere',
                                      changed() && 'text-diff-added font-bold'
                                    ]}
                                    role={fieldEditable(field) ? 'button' : undefined}
                                    tabindex={fieldEditable(field) ? 0 : undefined}
                                    onClick={() => props.onStartEdit(field)}
                                    onKeyDown={(event) => {
                                      if (!fieldEditable(field)) return
                                      if (event.key === 'Enter' || event.key === ' ') {
                                        event.preventDefault()
                                        props.onStartEdit(field)
                                      }
                                    }}
                                  >
                                    <TagsValueLines lines={proposed()} />
                                  </span>
                                }
                              >
                                <FieldEditor
                                  field={field}
                                  editValue={props.editValue}
                                  editArtists={props.editArtists}
                                  onEditValueChange={props.onEditValueChange}
                                  onEditArtist={props.onEditArtist}
                                  onCommitEdit={props.onCommitEdit}
                                  focusFieldEditor={props.focusFieldEditor}
                                />
                              </Show>
                            </div>
                            <div class="w-7 shrink-0 flex justify-end">
                              <Show when={changed() && !editing()}>
                                <IconButton
                                  icon="refresh-cw"
                                  label="Revert field"
                                  size="sm"
                                  onClick={() => revertField(field)}
                                />
                              </Show>
                            </div>
                          </div>
                        </td>
                      </Show>
                    </tr>
                  )
                }}
              </For>
            </tbody>
          </table>
        </div>

        <Show when={
          (props.state.files.original.embeddedCoverArtCount ?? 0) > 0 ||
          (props.state.files.original.oversizeArtCount ?? 0) > 0
        }>
          <label class="flex items-center gap-3">
            <Toggle
              on={props.state.files.apply.stripEmbeddedCoverArt}
              disabled={busy() || locked()}
              onChange={(value) => void window.gravlax.upload.setStripEmbeddedCoverArt(value)}
            />
            <span class="flex flex-col gap-0.5">
              <strong>Strip embedded cover art</strong>
              <small class="text-fg-muted">Also removes padding. External cover files stay unchanged.</small>
            </span>
          </label>
        </Show>

        <Show when={trackCount() > 0}>
          <section class="flex flex-col gap-4 pt-4 border-t border-border">
            <h3 class="m-0 text-lg font-semibold text-fg">Tracks</h3>
            <Show when={props.state.tags.orderingNotice}>
              {(notice) => <Callout tone="warning">{notice()}</Callout>}
            </Show>
            <Show when={positionNotice()}>
              {(notice) => <Callout tone="warning">{notice()}</Callout>}
            </Show>
            <Show when={(props.state.tags.completenessNotices ?? []).length > 0}>
              <Callout tone="warning">
                <div>
                  <For each={props.state.tags.completenessNotices}>{(notice) => <div>{notice}</div>}</For>
                  <div>Tracks may be missing from this folder. Upload the whole release.</div>
                </div>
              </Callout>
            </Show>
            <For each={Array.from({ length: trackCount() }, (_, index) => index)}>
              {(trackIndex) => {
                const currentTrack = (): Track | undefined => currentTracks()[trackIndex]
                const proposedTrack = (): Track | undefined => proposedTracks()[trackIndex]
                return (
                  <div class="flex flex-col gap-2">
                    <h4 class="m-0 text-md font-semibold text-fg-secondary">
                      {trackHeading(
                        keepExistingTags() ? currentTrack() : proposedTrack() ?? currentTrack(),
                        trackIndex,
                        multiDisc()
                      )}
                    </h4>
                    <table class="w-full border-collapse table-fixed">
                      <thead class="bg-surface">
                        <tr>
                          <th class={[thClass, col1Width()]}>Field</th>
                          <th class={[thClass, col2Width()]}>Current</th>
                          <Show when={!keepExistingTags()}>
                            <th class={thClass}>Proposed</th>
                          </Show>
                        </tr>
                      </thead>
                      <tbody>
                        <For each={[...TRACK_FIELD_ORDER]}>
                          {(field) => {
                            const current = (): string[] =>
                              displayTrackValueLines(currentTrack(), field)
                            const proposed = (): string[] =>
                              displayTrackValueLines(proposedTrack(), field)
                            const changed = (): boolean =>
                              !keepExistingTags() && !textValueLinesEqual(current(), proposed())
                            const editing = (): boolean =>
                              props.editingTrackIndex === trackIndex &&
                              props.editingField === field
                            const separatorPending = (): boolean =>
                              !keepExistingTags() &&
                              field === FIELD_ARTISTS &&
                              (proposedTrack()?.artists ?? []).some(artistCreditIsPending)
                            return (
                              <tr class={separatorPending() ? 'bg-hover' : undefined}>
                                <td class={['py-2 px-3 border-b border-border align-top font-medium', col1Width()]}>
                                  <div class="flex items-center gap-2 min-w-0">
                                    <span
                                      class="inline-flex items-center justify-center size-2 shrink-0"
                                      aria-hidden={ariaBool(!changed())}
                                    >
                                      <Show when={changed()}>
                                        <StatusDot tone="accent" title="Changed" />
                                      </Show>
                                    </span>
                                    {fieldDisplayName(field)}
                                  </div>
                                </td>
                                <td
                                  class={[
                                    'py-2 px-3 border-b border-border align-top font-mono wrap-anywhere',
                                    col2Width(),
                                    changed() ? 'text-diff-removed' : 'text-fg-muted'
                                  ]}
                                >
                                  <TagsValueLines lines={current()} />
                                </td>
                                <Show when={!keepExistingTags()}>
                                  <td class="py-2 px-3 border-b border-border align-top">
                                    <div class="flex items-start gap-1 min-w-0">
                                      <div class="flex-1 min-w-0">
                                        <Show
                                          when={editing()}
                                          fallback={
                                            <span
                                              class={[
                                                'font-mono block min-h-[1.2em] cursor-text wrap-anywhere',
                                                changed() && 'text-diff-added font-bold'
                                              ]}
                                              role="button"
                                              tabindex={0}
                                              onClick={() => props.onStartEdit(field, trackIndex)}
                                              onKeyDown={(event) => {
                                                if (event.key === 'Enter' || event.key === ' ') {
                                                  event.preventDefault()
                                                  props.onStartEdit(field, trackIndex)
                                                }
                                              }}
                                            >
                                              <TagsValueLines lines={proposed()} />
                                            </span>
                                          }
                                        >
                                          <FieldEditor
                                            field={field}
                                            editValue={props.editValue}
                                            editArtists={props.editArtists}
                                            onEditValueChange={props.onEditValueChange}
                                            onEditArtist={props.onEditArtist}
                                            onCommitEdit={props.onCommitEdit}
                                            focusFieldEditor={props.focusFieldEditor}
                                          />
                                        </Show>
                                      </div>
                                      <div class="w-7 shrink-0 flex justify-end">
                                        <Show when={changed() && !editing()}>
                                          <IconButton
                                            icon="refresh-cw"
                                            label="Revert field"
                                            size="sm"
                                            onClick={() => revertTrackField(trackIndex, field)}
                                          />
                                        </Show>
                                      </div>
                                    </div>
                                  </td>
                                </Show>
                              </tr>
                            )
                          }}
                        </For>
                      </tbody>
                    </table>
                  </div>
                )
              }}
            </For>
          </section>
        </Show>
      </Show>

      <section class="flex flex-col gap-3.5 pt-2">
        <div>
          <h3 class="m-0 text-lg font-semibold text-fg">Filenames</h3>
          <p class="m-0 text-fg-muted">
            Current names stay visible. Turn on a rename option to edit them for this upload.
          </p>
        </div>

        <label class="flex items-center gap-3">
          <Toggle
            on={props.state.files.apply.renameReleaseFolder}
            disabled={busy() || locked()}
            onChange={(value) => void window.gravlax.upload.setRenameReleaseFolder(value)}
          />
          <span class="flex flex-col gap-0.5">
            <strong>Rename release folder</strong>
            <small class="text-fg-muted">{props.config.naming.releaseFolderTemplate}</small>
          </span>
        </label>

        <div
          class={[
            'grid items-center gap-2.5',
            props.state.files.apply.renameReleaseFolder
              ? 'grid-cols-[minmax(150px,1fr)_auto_minmax(180px,1fr)_32px]'
              : 'grid-cols-[minmax(0,1fr)]'
          ]}
        >
          <span class="font-mono truncate text-fg-muted">
            {props.state.files.apply.currentFolderName}
          </span>
          <Show when={props.state.files.apply.renameReleaseFolder}>
            <span>→</span>
            <Input
              density="compact"
              mono
              disabled={busy() || locked()}
              value={props.state.files.apply.folderNameOverride ?? plan().folderName}
              onChange={(event) => void window.gravlax.upload.setFolderNameOverride(event.currentTarget.value)}
              onKeyDown={blurOnEnter}
              aria-label="Release folder name"
            />
            <IconButton
              icon="refresh-cw"
              label="Reset release folder name"
              size="sm"
              disabled={!props.state.files.apply.folderNameOverride || busy() || locked()}
              onClick={() => void window.gravlax.upload.setFolderNameOverride()}
            />
          </Show>
        </div>

        <label class="flex items-center gap-3">
          <Toggle
            on={props.state.files.apply.renameTrackFiles}
            disabled={busy() || locked()}
            onChange={(value) => void window.gravlax.upload.setRenameTrackFiles(value)}
          />
          <span class="flex flex-col gap-0.5">
            <strong>Rename FLAC tracks</strong>
            <small class="text-fg-muted">
              {trackFileTemplateFor(props.config.naming, props.state.tags.proposed ?? {})}
            </small>
          </span>
        </label>

        <Show when={
          props.state.files.apply.renameTrackFiles
            ? (plan().folders?.length ?? 0) > 0
            : currentFolders().length > 0
        }>
          <div class="mt-2 text-fg-secondary text-sm font-semibold">Folders</div>
          <Show
            when={props.state.files.apply.renameTrackFiles}
            fallback={
              <div class="flex flex-col gap-2">
                <For each={currentFolders()}>
                  {(folder) => (
                    <div class="grid grid-cols-[minmax(0,1fr)] items-center gap-2.5">
                      <span class="font-mono truncate text-fg-muted">{folder.currentPath}</span>
                    </div>
                  )}
                </For>
              </div>
            }
          >
            <div class="flex flex-col gap-2">
              <For each={plan().folders ?? []}>
              {(folder) => (
                <div class="grid gap-1">
                  <div class="grid grid-cols-[minmax(150px,1fr)_auto_minmax(180px,1fr)_32px] items-center gap-2.5">
                    <span class="font-mono truncate text-fg-muted">{folder.currentPath}</span>
                    <span>→</span>
                    <div class="flex items-center min-w-0">
                      <Show when={folder.targetPath.slice(0, -folder.targetName.length)}>
                        <span class="font-mono flex-none text-fg-muted">
                          {folder.targetPath.slice(0, -folder.targetName.length)}
                        </span>
                      </Show>
                      <Input
                        density="compact"
                        mono
                        disabled={busy() || locked()}
                        value={payloadState(folder.id)?.nameOverride ?? folder.targetName}
                        onChange={(event) => void window.gravlax.upload.setPayloadNameOverride(folder.id, event.currentTarget.value)}
                        onKeyDown={blurOnEnter}
                        aria-label={`Folder name for ${folder.currentPath}`}
                      />
                    </div>
                    <IconButton
                      icon="refresh-cw"
                      label="Reset folder name"
                      size="sm"
                      disabled={!payloadState(folder.id)?.nameOverride || busy() || locked()}
                      onClick={() => void window.gravlax.upload.setPayloadNameOverride(folder.id)}
                    />
                  </div>
                  <For each={pathErrors(folder.currentPath, folder.targetPath)}>
                    {(error) => <div class="pl-[calc(38%+12px)] text-error text-sm">{error}</div>}
                  </For>
                </div>
              )}
              </For>
            </div>
          </Show>
        </Show>

        <Show when={plan().files.length > 0}>
          <div class="mt-2 text-fg-secondary text-sm font-semibold">FLAC tracks</div>
          <div class="flex flex-col gap-2">
            <For each={plan().files} keyed={false}>
              {(file) => {
                const stateFile = () =>
                  props.state.files.apply.files.find((item) => item.id === file().id)
                return (
                  <div class="grid gap-1">
                    <div
                      class={[
                        'grid items-center gap-2.5',
                        props.state.files.apply.renameTrackFiles
                          ? 'grid-cols-[minmax(150px,1fr)_auto_minmax(180px,1fr)_32px]'
                          : 'grid-cols-[minmax(0,1fr)]'
                      ]}
                    >
                      <span class="font-mono truncate text-fg-muted">{file().currentPath}</span>
                      <Show when={props.state.files.apply.renameTrackFiles}>
                        <span>→</span>
                        <div class="flex items-center min-w-0">
                          <Show when={file().targetPath.slice(0, -file().targetFilename.length)}>
                            <span class="font-mono flex-none text-fg-muted">
                              {file().targetPath.slice(0, -file().targetFilename.length)}
                            </span>
                          </Show>
                          <FixedExtensionInput
                            disabled={busy() || locked()}
                            extension=".flac"
                            value={withoutExtension(file().targetFilename, '.flac')}
                            onChange={(value) =>
                              void window.gravlax.upload.setFilenameOverride(
                                file().id,
                                withExtension(value, '.flac')
                              )
                            }
                            label={`Filename without the fixed FLAC extension for ${file().currentPath}`}
                          />
                        </div>
                        <IconButton
                          icon="refresh-cw"
                          label="Reset filename"
                          size="sm"
                          disabled={!stateFile()?.filenameOverride || busy() || locked()}
                          onClick={() => void window.gravlax.upload.setFilenameOverride(file().id)}
                        />
                      </Show>
                    </div>
                    <For each={pathErrors(file().currentPath, file().targetPath)}>
                      {(error) => (
                        <div
                          class={[
                            'text-error text-sm',
                            props.state.files.apply.renameTrackFiles
                              ? 'pl-[calc(38%+12px)]'
                              : 'pl-0'
                          ]}
                        >
                          {error}
                        </div>
                      )}
                    </For>
                  </div>
                )
              }}
            </For>
          </div>
        </Show>

        <Show when={(plan().payloadFiles ?? []).some((file) => !file.track)}>
          <div class="mt-2 text-fg-secondary text-sm font-semibold">Other files</div>
          <div class="flex flex-col gap-2">
            <For each={(plan().payloadFiles ?? []).filter((file) => !file.track)}>
              {(file) => (
                <div class="grid gap-1">
                  <div
                    class={[
                      'grid items-center gap-2.5',
                      props.state.files.apply.renameTrackFiles
                        ? 'grid-cols-[minmax(150px,1fr)_auto_minmax(180px,1fr)_32px]'
                        : 'grid-cols-[minmax(0,1fr)]'
                    ]}
                  >
                    <span class="font-mono truncate text-fg-muted">{file.currentPath}</span>
                    <Show when={props.state.files.apply.renameTrackFiles}>
                      <span>→</span>
                      <div class="flex items-center min-w-0">
                        <Show when={file.targetPath.slice(0, -file.targetName.length)}>
                          <span class="font-mono flex-none text-fg-muted">
                            {file.targetPath.slice(0, -file.targetName.length)}
                          </span>
                        </Show>
                        <Show
                          when={filenameExtension(
                            payloadState(file.id)?.originalPath ?? file.currentPath
                          )}
                          fallback={
                            <Input
                              density="compact"
                              mono
                              disabled={busy() || locked()}
                              value={payloadState(file.id)?.nameOverride ?? file.targetName}
                              onChange={(event) => void window.gravlax.upload.setPayloadNameOverride(file.id, event.currentTarget.value)}
                              onKeyDown={blurOnEnter}
                              aria-label={`Filename for ${file.currentPath}`}
                            />
                          }
                        >
                          {(extension) => (
                            <FixedExtensionInput
                              disabled={busy() || locked()}
                              extension={extension()}
                              value={withoutExtension(file.targetName, extension())}
                              onChange={(value) =>
                                void window.gravlax.upload.setPayloadNameOverride(
                                  file.id,
                                  withExtension(value, extension())
                                )
                              }
                              label={`Filename without the fixed ${extension()} extension for ${file.currentPath}`}
                            />
                          )}
                        </Show>
                      </div>
                      <IconButton
                        icon="refresh-cw"
                        label="Reset filename"
                        size="sm"
                        disabled={!payloadState(file.id)?.nameOverride || busy() || locked()}
                        onClick={() => void window.gravlax.upload.setPayloadNameOverride(file.id)}
                      />
                    </Show>
                  </div>
                  <For each={pathErrors(file.currentPath, file.targetPath)}>
                    {(error) => (
                      <div
                        class={[
                          'text-error text-sm',
                          props.state.files.apply.renameTrackFiles
                            ? 'pl-[calc(38%+12px)]'
                            : 'pl-0'
                        ]}
                      >
                        {error}
                      </div>
                    )}
                  </For>
                </div>
              )}
            </For>
          </div>
        </Show>

        <Show when={plan().errors.length > 0}>
          <Callout tone="error">
            <div>
              <For each={plan().errors}>{(error) => <div>{error}</div>}</For>
            </div>
          </Callout>
        </Show>
        <Show when={plan().warnings.length > 0}>
          <Callout tone="warning">
            <div>
              <For each={plan().warnings}>{(warning) => <div>{warning}</div>}</For>
              <div>Turn on a rename option to fix these names.</div>
            </div>
          </Callout>
        </Show>
      </section>
    </div>
  )
}

function FixedExtensionInput(props: {
  disabled: boolean
  extension: string
  value: string
  onChange: (value: string) => void
  label: string
}) {
  return (
    <label class="flex flex-1 items-stretch min-w-0 overflow-hidden bg-base border border-border rounded-sm focus-within:border-border-focus focus-within:ring-focus">
      <Input
        density="compact"
        bare
        mono
        fullWidth={false}
        class="field-sizing-content flex-[0_1_auto] w-auto pr-0 focus-visible:shadow-none"
        disabled={props.disabled}
        value={props.value}
        onChange={(event) => props.onChange(event.currentTarget.value)}
        onKeyDown={blurOnEnter}
        aria-label={props.label}
      />
      <span class="font-mono flex items-center py-1.5 pr-2.5 pl-0 text-fg-muted select-none" aria-hidden="true">
        {props.extension}
      </span>
    </label>
  )
}

function withoutExtension(filename: string, extension: string): string {
  return filename.toLocaleLowerCase().endsWith(extension.toLocaleLowerCase())
    ? filename.slice(0, -extension.length)
    : filename
}

function withExtension(stem: string, extension: string): string | undefined {
  return stem ? `${stem}${extension}` : undefined
}

function filenameExtension(filename: string): string {
  const index = filename.lastIndexOf('.')
  return index > 0 ? filename.slice(index) : ''
}

function TagsValueLines(props: { lines: string[] }) {
  return (
    <span class="flex flex-col items-start gap-0.5 min-w-0">
      <For each={props.lines}>{(line) => <span class="block min-w-0 wrap-anywhere">{line}</span>}</For>
    </span>
  )
}

function FieldEditor(props: {
  field: string
  editValue: string
  editArtists: Artist[]
  onEditValueChange: (value: string) => void
  onEditArtist: (action: ArtistEditAction) => void
  onCommitEdit: (value?: string) => void
  focusFieldEditor: (el: HTMLInputElement | HTMLTextAreaElement) => void
}) {
  return (
    <Show
      when={props.field === FIELD_ARTISTS}
      fallback={
        <Show
          when={props.field === FIELD_RELEASE_TYPE}
          fallback={
            <Show
              when={fieldMultiline(props.field)}
              fallback={
                <Input
                  density="inline"
                  mono
                  surface="surface"
                  ref={props.focusFieldEditor}
                  value={props.editValue}
                  onInput={(event) => props.onEditValueChange(event.currentTarget.value)}
                  onBlur={(event) => props.onCommitEdit(event.currentTarget.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault()
                      props.onCommitEdit(event.currentTarget.value)
                    }
                  }}
                />
              }
            >
              <Textarea
                density="inline"
                mono
                surface="surface"
                ref={props.focusFieldEditor}
                rows={Math.max(3, props.editValue.split('\n').length)}
                value={props.editValue}
                onInput={(event) => props.onEditValueChange(event.currentTarget.value)}
                onBlur={(event) => props.onCommitEdit(event.currentTarget.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.shiftKey) {
                    event.preventDefault()
                    props.onCommitEdit(event.currentTarget.value)
                  }
                }}
              />
            </Show>
          }
        >
          <Select
            value={props.editValue}
            options={[...STANDARD_RELEASE_TYPES]}
            onChange={(value) => props.onCommitEdit(value)}
          />
        </Show>
      }
    >
      <ArtistsEditor
        artists={props.editArtists}
        onEdit={props.onEditArtist}
        onCommit={() => props.onCommitEdit()}
        onFieldBlur={() => props.onCommitEdit()}
      />
    </Show>
  )
}
