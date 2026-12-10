import { For, Show, createEffect, createMemo, createSignal, snapshot } from 'solid-js'
import type {
  Config,
  TrackerGroupDetail,
  TrackerGroupSuggestion,
  UploadFlowStateJSON,
  UploadTrackerId
} from '@shared/types'
import { enabledTrackerOptions } from '@shared/config/trackers'
import { isUploadTrackerId } from '@shared/trackers'
import { parseTorrentPageRef } from '@shared/upload/dupeSearch'
import { withGroupIdForTracker } from '@shared/upload/groupIds'
import { stepIndexOf } from '@shared/upload/stepGating'
import { formatByteSize } from '@shared/format'
import { Badge, Button, Callout, Card, Field, Icon, IconButton, Input, ariaBool } from '../../ui'
import { TrackerIcon, trackerLabel } from '../../components/TrackerIcon'
import { createSelectedGroupId } from './groupSelection'

function formatGroupTitle(s: {
  artist: string
  groupName: string
  year?: number
}): string {
  const artist = s.artist.trim() || 'Unknown artist'
  const album = s.groupName.trim() || 'Untitled'
  const year = s.year ? ` (${s.year})` : ''
  return `${artist} – ${album}${year}`
}

function formatSuggestionMeta(s: TrackerGroupSuggestion): string {
  const parts: string[] = []
  if (s.releaseType) parts.push(String(s.releaseType))
  if (s.tags.length > 0) parts.push(s.tags.slice(0, 6).join(', '))
  return parts.join(' · ')
}

function formatTorrentLine(t: TrackerGroupDetail['torrents'][number]): string {
  const parts = [t.media, t.format, t.encoding].filter(Boolean)
  const remasterBits = [
    t.remasterYear ? String(t.remasterYear) : '',
    t.remasterTitle ?? '',
    t.remasterRecordLabel ?? '',
    t.remasterCatalogueNumber ?? ''
  ].filter(Boolean)
  if (remasterBits.length > 0) parts.push(remasterBits.join(' / '))
  if (t.size != null) parts.push(formatByteSize(t.size))
  return parts.join(' · ') || 'Torrent'
}

function choiceCardClass(selected: boolean, extra?: string): Array<string | false | undefined> {
  return [
    'block w-full text-left text-inherit border rounded-md p-4 transition-colors duration-120 ease-snappy app-no-drag',
    selected
      ? 'border-accent bg-accent-dim shadow-[inset_0_0_0_1px_var(--accent-border)] focus-visible:ring-focus'
      : 'border-border bg-raised hover:border-border-strong',
    extra
  ]
}

function TrackerGroupPanel(props: {
  trackerId: UploadTrackerId
  state: UploadFlowStateJSON
  results: TrackerGroupSuggestion[]
  queryStrings?: string[]
  status: string | undefined
  divided?: boolean
}) {
  const upload = () => props.state.upload
  const groupId = createSelectedGroupId(upload, () => props.trackerId)
  const [manualInput, setManualInput] = createSignal('')
  const [manualError, setManualError] = createSignal('')
  const [detail, setDetail] = createSignal<TrackerGroupDetail | null>(null)
  const [detailLoading, setDetailLoading] = createSignal(false)
  const [detailError, setDetailError] = createSignal('')
  const [showAll, setShowAll] = createSignal(false)

  const visibleResults = createMemo(() =>
    showAll() ? props.results : props.results.slice(0, 5)
  )
  const hiddenCount = createMemo(() => Math.max(0, props.results.length - 5))

  createEffect(
    () => ({ id: groupId(), trackerId: props.trackerId }),
    ({ id, trackerId }) => {
      if (id == null) {
        setDetail(null)
        setDetailError('')
        setDetailLoading(false)
        return
      }

      let cancelled = false
      setDetailLoading(true)
      setDetailError('')
      void window.gravlax.upload
        .fetchTorrentGroup(trackerId, id)
        .then((next) => {
          if (cancelled) return
          setDetail(next)
          setDetailLoading(false)
        })
        .catch((err: unknown) => {
          if (cancelled) return
          setDetail(null)
          setDetailError(String((err as Error).message ?? err))
          setDetailLoading(false)
        })

      return () => {
        cancelled = true
      }
    }
  )

  const patchGroupId = (nextGroupId: number | null): void => {
    void window.gravlax.upload.updateUploadReport({
      groupIds: snapshot(withGroupIdForTracker(upload().groupIds, props.trackerId, nextGroupId))
    })
  }

  const selectNewGroup = (): void => {
    setManualInput('')
    setManualError('')
    patchGroupId(null)
  }

  const selectSuggestion = (suggestion: TrackerGroupSuggestion): void => {
    setManualInput('')
    setManualError('')
    patchGroupId(suggestion.groupId)
  }

  const applyManual = async (): Promise<void> => {
    setManualError('')
    const raw = manualInput().trim()
    if (!raw) {
      selectNewGroup()
      return
    }

    const parsed = parseTorrentPageRef(raw)
    if (!parsed) {
      setManualError('Enter a group ID or torrents.php URL.')
      return
    }

    if (parsed.groupId != null) {
      patchGroupId(parsed.groupId)
      return
    }

    if (parsed.torrentId != null) {
      try {
        const resolved = await window.gravlax.upload.resolveTorrentGroupId(
          props.trackerId,
          parsed.torrentId
        )
        if (resolved == null) {
          setManualError('Could not resolve group ID from torrent ID.')
          return
        }
        patchGroupId(resolved)
      } catch (err) {
        setManualError(String((err as Error).message ?? err))
      }
    }
  }

  return (
    <div
      class={[
        'flex flex-col gap-3',
        props.divided && 'border-t border-border-strong pt-4 mt-1'
      ]}
    >
      <div class="flex items-center gap-2 flex-wrap">
        <span class="inline-flex items-center gap-2">
          <TrackerIcon trackerId={props.trackerId} size={18} />
          <strong>{trackerLabel(props.trackerId)}</strong>
        </span>
        <Show when={groupId() != null}>
          <Badge tone="warning">Group #{groupId()}</Badge>
        </Show>
        <Show when={groupId() == null}>
          <Badge tone="info">New group</Badge>
        </Show>
      </div>
      <Show when={(props.queryStrings?.length ?? 0) > 0}>
        <div class="text-sm text-fg-muted wrap-anywhere font-mono">
          Matches for: {props.queryStrings!.join(' · ')}
        </div>
      </Show>

      <button
        type="button"
        class={choiceCardClass(groupId() == null)}
        aria-pressed={ariaBool(groupId() == null)}
        onClick={selectNewGroup}
      >
        <div class="flex items-start gap-3">
          <div class="flex-1 min-w-0">
            <div class="font-semibold">New group</div>
            <div class="text-sm text-fg-secondary">
              Create a new torrent group on {trackerLabel(props.trackerId)}.
            </div>
          </div>
          <Show when={groupId() == null}>
            <Icon name="check" size={16} class="text-accent shrink-0" />
          </Show>
        </div>
      </button>

      <Show
        when={props.results.length > 0}
        fallback={
          <Show when={props.status === 'done'}>
            <div class="text-sm text-fg-muted">No matching groups found.</div>
          </Show>
        }
      >
        <For each={visibleResults()} keyed={false}>
          {(result) => {
            const selected = () => groupId() === result().groupId
            return (
              <div class="flex items-stretch gap-1">
                <button
                  type="button"
                  class={choiceCardClass(selected(), 'flex-1 min-w-0')}
                  aria-pressed={ariaBool(selected())}
                  onClick={() => selectSuggestion(result())}
                >
                  <div class="flex items-start gap-3">
                    <div class="flex-1 min-w-0">
                      <div class="font-semibold">{formatGroupTitle(result())}</div>
                      <div class="text-sm text-fg-secondary">
                        <Show when={formatSuggestionMeta(result())}>
                          {(meta) => <span>{meta()}</span>}
                        </Show>
                      </div>
                      <div class="font-mono text-sm text-fg-muted mt-1 wrap-anywhere">
                        #{result().groupId}
                      </div>
                    </div>
                    <Show when={selected()}>
                      <Icon name="check" size={16} class="text-accent shrink-0" />
                    </Show>
                  </div>
                </button>
                <IconButton
                  icon="external-link"
                  label="Open group on tracker"
                  size="sm"
                  onClick={(event: MouseEvent) => {
                    event.stopPropagation()
                    void window.gravlax.shell.openExternal(result().url)
                  }}
                />
              </div>
            )
          }}
        </For>

        <Show when={hiddenCount() > 0 && !showAll()}>
          <Button variant="link" class="self-start" onClick={() => setShowAll(true)}>
            Show all {props.results.length} results
          </Button>
        </Show>
        <Show when={showAll() && props.results.length > 5}>
          <Button variant="link" class="self-start" onClick={() => setShowAll(false)}>
            Show fewer
          </Button>
        </Show>
      </Show>

      <Show when={groupId() != null}>
        <div class="flex flex-col gap-2 pt-2 border-t border-border">
          <Show when={detail()}>
            {(d) => (
              <div class="flex items-center gap-2">
                <div class="flex-1 min-w-0 text-sm font-semibold">{formatGroupTitle(d())}</div>
                <IconButton
                  icon="external-link"
                  label="Open group on tracker"
                  size="sm"
                  onClick={() => {
                    void window.gravlax.shell.openExternal(d().url)
                  }}
                />
              </div>
            )}
          </Show>
          <div class="text-sm font-semibold text-fg-secondary">Existing torrents in group</div>
          <Show when={detailLoading()}>
            <div class="text-sm text-fg-muted">Loading group details…</div>
          </Show>
          <Show when={detailError()}>
            {(error) => <Callout tone="error">{error()}</Callout>}
          </Show>
          <Show when={detail()}>
            {(d) => (
              <div class="flex flex-col gap-1 text-sm text-fg-secondary font-mono">
                <For
                  each={d().torrents}
                  fallback={<div class="text-sm text-fg-muted">No torrents listed.</div>}
                >
                  {(torrent) => <div>{formatTorrentLine(torrent)}</div>}
                </For>
              </div>
            )}
          </Show>
        </div>
      </Show>

      <div class="flex items-end gap-3">
        <Field label="Group ID or URL" for={`group-manual-${props.trackerId}`} class="flex-1">
          <Input
            id={`group-manual-${props.trackerId}`}
            mono
            type="text"
            value={manualInput()}
            placeholder="12345 or torrents.php?id=…"
            onInput={(e) => setManualInput(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void applyManual()
            }}
          />
        </Field>
        <Button variant="secondary" onClick={() => void applyManual()}>
          Apply
        </Button>
      </div>
      <Show when={manualError()}>
        {(error) => <Callout tone="error">{error()}</Callout>}
      </Show>
    </div>
  )
}

export function GroupSuggestions(props: {
  state: UploadFlowStateJSON
  config: Config
  eligibleTrackerIds: readonly UploadTrackerId[]
}) {
  const upload = () => props.state.upload
  const groupSearch = () => upload().groupSearch

  const enabledTrackers = createMemo(() => enabledTrackerOptions(props.config))

  const destinationTrackers = createMemo(() => {
    const selected = (upload().selectedTrackerIds ?? []).filter(isUploadTrackerId)
    return selected.filter(
      (id) => enabledTrackers().includes(id) && props.eligibleTrackerIds.includes(id)
    )
  })

  const hasPerTrackerQueries = createMemo(() => {
    const byTracker = groupSearch()?.queriesByTracker
    const trackers = destinationTrackers()
    if (!byTracker || trackers.length <= 1) return false
    const lists = trackers.map((id) => (byTracker[id] ?? []).join('\0'))
    return new Set(lists).size > 1
  })

  const queryLabel = createMemo(() => {
    if (hasPerTrackerQueries()) return ''
    const trackers = destinationTrackers()
    const firstTracker = trackers[0]
    const byTracker = groupSearch()?.queriesByTracker
    const strings =
      trackers.length === 1 && firstTracker && byTracker?.[firstTracker]
        ? byTracker[firstTracker]
        : (groupSearch()?.queryStrings ?? [])
    if (strings.length === 0) return ''
    return strings.join(' · ')
  })

  const resultsFor = (trackerId: UploadTrackerId): TrackerGroupSuggestion[] =>
    (groupSearch()?.results ?? []).filter((r) => r.trackerId === trackerId)

  const searched = (): boolean => {
    const status = groupSearch()?.status
    return status === 'running' || status === 'done' || status === 'failed'
  }

  const search = (): void => {
    void window.gravlax.upload.searchTrackerGroups({ force: true })
  }

  createEffect(
    // A new key per title or destination change, so each one searches again
    // until a search starts.
    () => {
      if (props.state.currentStep !== stepIndexOf('upload')) return null
      const title = (upload().title ?? '').trim()
      if (!title || destinationTrackers().length === 0 || searched()) return null
      return `${title}\n${destinationTrackers().join(',')}`
    },
    (key) => {
      if (key !== null) void window.gravlax.upload.searchTrackerGroups()
    }
  )

  return (
    <Card class="flex flex-col gap-3 mb-4">
      <div class="flex items-start justify-between gap-3">
        <div>
          <div class="font-semibold">Existing groups</div>
          <Show when={queryLabel()}>
            <div class="mt-1 text-sm text-fg-muted wrap-anywhere font-mono">
              Matches for: {queryLabel()}
            </div>
          </Show>
        </div>
        <Button variant="secondary" onClick={search} disabled={destinationTrackers().length === 0}>
          {searched() ? 'Search again' : 'Search'}
        </Button>
      </div>

      <Show when={enabledTrackers().length === 0}>
        <Callout tone="warning">
          No trackers enabled. Enable Redacted and/or Orpheus in Settings → Trackers.
        </Callout>
      </Show>

      <Show when={enabledTrackers().length > 0 && destinationTrackers().length === 0}>
        <Callout tone="info">Select at least one destination above to choose groups.</Callout>
      </Show>

      <Show when={groupSearch()?.status === 'running' && destinationTrackers().length > 0}>
        <Callout tone="info">Searching trackers for matching groups…</Callout>
      </Show>

      <Show when={groupSearch()?.status === 'failed' && groupSearch()?.error}>
        {(error) => <Callout tone="error">{error()}</Callout>}
      </Show>

      <For each={destinationTrackers()}>
        {(trackerId, index) => (
          <TrackerGroupPanel
            trackerId={trackerId}
            state={props.state}
            results={resultsFor(trackerId)}
            queryStrings={
              hasPerTrackerQueries() ? (groupSearch()?.queriesByTracker?.[trackerId] ?? []) : undefined
            }
            status={groupSearch()?.status}
            divided={index() > 0}
          />
        )}
      </For>
    </Card>
  )
}
