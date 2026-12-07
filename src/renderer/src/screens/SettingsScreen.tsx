import { For, Match, Show, Switch, createEffect, createMemo, createSignal, onSettled, untrack } from 'solid-js'
import type { Config, FieldMetadata, NotifyPayload, SectionID, ValidationIssue } from '@shared/types/config'
import type { WorkspaceChange, WorkspaceInfo } from '@shared/ipc'
import { totalUploads, type UpdateCheckResult, type UploadStats } from '@shared/types'
import { UPLOAD_TRACKER_IDS, trackerName, type UploadTrackerId } from '@shared/trackers'
import { isThemePreference } from '@shared/theme'
import { sections } from '@shared/config/sections'
import { normalizeTrackerHosts } from '@shared/config/trackers'
import { formatByteSize } from '@shared/format'
import {
  Badge,
  Button,
  Callout,
  ContentFrame,
  Divider,
  FieldLabel,
  Icon,
  Input,
  Kbd,
  Modal,
  Select,
  type IconName
} from '../ui'
import { blurOnEnter, hasPrimaryModifier } from '../keybinds'
import { SalmonImportPanel } from './SalmonImportPanel'
import { DescriptionTemplatePanel } from './DescriptionTemplatePanel'
import {
  FileNamingPanel,
  ImageHostsPanel,
  MetadataProvidersPanel,
  SeedboxPanel,
  SpectralsPanel,
  TrackersPanel
} from './SettingsPanels'
import { Field, FieldError, ToggleField } from './SettingsPrimitives'
import { TorrentClientPanel } from './TorrentClientPanel'

/** Not a config section — a pane in the same sidebar. Kept out of SectionID so
 *  Config indexing, resetSection and the IPC enum stay exhaustive. */
const IMPORT_PANE = {
  id: 'import' as const,
  title: 'Import',
  description: 'Bring settings across from a smoked-salmon config.toml.'
}
const WORKSPACE_PANE = {
  id: 'workspace' as const,
  title: 'Workspace',
  description: 'Manage local files Gravlax creates while it prepares uploads.'
}
const STATISTICS_PANE = {
  id: 'statistics' as const,
  title: 'Statistics',
  description: 'Your successful uploads by format and tracker.'
}
const UPDATES_PANE = {
  id: 'updates' as const,
  title: 'Updates',
  description: 'Check for new Gravlax releases.'
}
type PaneID =
  | SectionID
  | typeof IMPORT_PANE.id
  | typeof WORKSPACE_PANE.id
  | typeof STATISTICS_PANE.id
  | typeof UPDATES_PANE.id

const SECTION_ICONS: Partial<Record<PaneID, IconName>> = {
  import: 'upload',
  workspace: 'trash-2',
  statistics: 'activity',
  updates: 'download',
  appearance: 'sun',
  directories: 'folder',
  tools: 'settings',
  trackers: 'globe',
  metadataProviders: 'music',
  imageHosts: 'image',
  torrentClient: 'download',
  transfer: 'external-link',
  naming: 'settings',
  descriptions: 'bbcode',
  spectral: 'activity',
  cleanup: 'trash-2',
  workflow: 'settings'
}

export function SettingsScreen(props: {
  config: Config
  stats: UploadStats | null
  update: UpdateCheckResult | null
  updateChecking: boolean
  onChange: (cfg: Config) => void
  onBack: () => void
  onNotify: (payload: NotifyPayload) => void
  onCheckUpdates: () => void
  initialPane?: SectionID
  initialTrackerId?: UploadTrackerId
}) {
  // The pane and the draft start from the props once; later prop changes must not reset them.
  const [paneId, setPaneId] = createSignal<PaneID>(
    untrack(() => props.initialPane ?? sections()[0]!.id)
  )
  const [draft, setDraft] = createSignal(untrack(() => structuredClone(props.config)))
  const [dirty, setDirty] = createSignal(false)
  const [issues, setIssues] = createSignal<ValidationIssue[]>([])
  const [saveAttempt, setSaveAttempt] = createSignal(0)
  const [leavePrompt, setLeavePrompt] = createSignal(false)
  const [resetPrompt, setResetPrompt] = createSignal(false)
  const [workspaceChangePrompt, setWorkspaceChangePrompt] = createSignal<WorkspaceChange>()
  const [revealed, setRevealed] = createSignal<Record<string, boolean>>({})
  const [query, setQuery] = createSignal('')
  let validateTimer: number | undefined

  const clearValidateTimer = (): void => {
    if (validateTimer !== undefined) {
      window.clearTimeout(validateTimer)
      validateTimer = undefined
    }
  }

  onSettled(() => {
    if (!props.initialTrackerId) return
    requestAnimationFrame(() => {
      document.getElementById(`settings-tracker-${props.initialTrackerId}`)?.scrollIntoView({ block: 'start' })
    })
  })

  createEffect(
    () => props.config.appearance.theme,
    (theme) => {
      setDraft((d) => {
        if (d.appearance.theme === theme) return d
        return { ...d, appearance: { ...d.appearance, theme } }
      })
    }
  )

  /** The template editor needs the width, so the pane list shrinks to icons. */
  const rail = (): boolean => paneId() === 'descriptions'
  // The search box is hidden in the rail, so a filter must not linger there.
  createEffect(rail, (isRail) => {
    if (isRail) setQuery('')
  })

  /** Undefined on the import pane, which has no fields to render. */
  const section = createMemo(() => sections().find((s) => s.id === paneId()))
  const paneTitle = (): string =>
    section()?.title ??
    (paneId() === 'workspace'
      ? WORKSPACE_PANE.title
      : paneId() === 'statistics'
        ? STATISTICS_PANE.title
        : paneId() === 'updates'
          ? UPDATES_PANE.title
          : IMPORT_PANE.title)
  const paneDescription = (): string | undefined => {
    const current = section()
    if (current) return current.description
    if (paneId() === 'workspace') return WORKSPACE_PANE.description
    if (paneId() === 'statistics') return STATISTICS_PANE.description
    if (paneId() === 'updates') return UPDATES_PANE.description
    return IMPORT_PANE.description
  }

  const panes = createMemo(() => {
    const q = query().trim().toLowerCase()
    const matchesPane = (
      pane:
        | typeof IMPORT_PANE
        | typeof WORKSPACE_PANE
        | typeof STATISTICS_PANE
        | typeof UPDATES_PANE,
      keywords: string
    ): boolean =>
      pane.title.toLowerCase().includes(q) ||
      pane.description.toLowerCase().includes(q) ||
      keywords.includes(q)
    const matchesImport = matchesPane(IMPORT_PANE, 'smoked-salmon toml')
    const matchesWorkspace = matchesPane(
      WORKSPACE_PANE,
      'clear cache destructive upload files folder location directory'
    )
    const matchesStatistics = matchesPane(STATISTICS_PANE, 'uploads formats trackers')
    const matchesUpdates = matchesPane(UPDATES_PANE, 'version release download update')
    if (!q) return [...sections(), IMPORT_PANE, STATISTICS_PANE, WORKSPACE_PANE, UPDATES_PANE]
    const matched = sections().filter((s) => {
      if (s.title.toLowerCase().includes(q) || s.description?.toLowerCase().includes(q)) return true
      return s.fields.some(
        (f) =>
          f.label.toLowerCase().includes(q) ||
          f.name.toLowerCase().includes(q) ||
          f.description?.toLowerCase().includes(q)
      )
    })
    return [
      ...matched,
      ...(matchesImport ? [IMPORT_PANE] : []),
      ...(matchesStatistics ? [STATISTICS_PANE] : []),
      ...(matchesWorkspace ? [WORKSPACE_PANE] : []),
      ...(matchesUpdates ? [UPDATES_PANE] : [])
    ]
  })

  const sectionIssues = createMemo(() =>
    issues().filter((issue) =>
      paneId() === 'workspace'
        ? issue.section === 'directories' && issue.field === 'workspace'
        : issue.section === paneId()
    )
  )

  const markDirty = (next: Config): void => {
    setDraft(next)
    setDirty(true)
  }

  const save = async (confirmedChange?: WorkspaceChange): Promise<boolean> => {
    clearValidateTimer()
    const normalized = normalizeTrackerHosts(draft())
    setDraft(normalized)
    const result = await window.gravlax.config.save(
      normalized,
      confirmedChange
        ? { confirmWorkspaceChange: { from: confirmedChange.from, to: confirmedChange.to } }
        : undefined
    )
    if (!result.ok) {
      if (result.reason === 'workspace-reset-required') {
        setWorkspaceChangePrompt(result.change)
        setPaneId('workspace')
        return false
      }
      setIssues(result.issues)
      setSaveAttempt((n) => n + 1)
      const first = result.issues[0]
      if (first) {
        setPaneId(
          first.section === 'directories' && first.field === 'workspace'
            ? 'workspace'
            : first.section
        )
        props.onNotify({
          level: 'error',
          message: `Save blocked: ${first.message}`
        })
      }
      return false
    }
    setIssues([])
    setWorkspaceChangePrompt(undefined)
    setDirty(false)
    props.onChange(normalized)
    props.onNotify({ level: 'success', message: 'Settings saved.' })
    return true
  }

  const tryBack = async (): Promise<void> => {
    if (!dirty()) {
      props.onBack()
      return
    }
    setLeavePrompt(true)
  }

  onSettled(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (leavePrompt() || resetPrompt() || workspaceChangePrompt()) return
      if (hasPrimaryModifier(event) && event.key.toLowerCase() === 's') {
        event.preventDefault()
        event.stopPropagation()
        void save()
        return
      }
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        void tryBack()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      clearValidateTimer()
    }
  })

  return (
    <div class="flex flex-1 min-h-0">
      <aside
        class={[
          'flex-none border-r border-border bg-surface py-4 px-2 flex flex-col gap-3 min-h-0 transition-[width] duration-160 ease-snappy',
          rail() ? 'w-14' : 'w-60'
        ]}
      >
        <Show when={!rail()}>
          <div class="px-2 font-bold">Settings</div>
          <div class="relative px-1">
            <span class="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-fg-muted flex">
              <Icon name="search" size={14} />
            </span>
            <Input
              type="search"
              surface="surface"
              placeholder="Search settings…"
              value={query()}
              onInput={(e) => setQuery(e.currentTarget.value)}
              class="pl-8 text-sm"
            />
          </div>
        </Show>
        <div class="flex-1 overflow-auto">
          <For each={panes()}>
            {(s) => (
              <button
                type="button"
                onClick={() => setPaneId(s.id)}
                title={rail() ? s.title : undefined}
                aria-label={s.title}
                class={[
                  'relative flex w-full items-center gap-2 text-left py-2 px-2.5 border border-transparent rounded-sm transition-colors duration-120 ease-snappy',
                  rail() && 'justify-center',
                  s.id === paneId()
                    ? 'bg-accent-dim text-accent font-semibold'
                    : 'bg-transparent text-fg font-normal hover:bg-hover'
                ]}
              >
                <Icon name={SECTION_ICONS[s.id] ?? 'settings'} size={rail() ? 16 : 14} />
                <Show when={!rail()}>
                  <span class="flex-1">{s.title}</span>
                </Show>
                <Show when={issues().some((i) => i.section === s.id)}>
                  <Show when={rail()} fallback={<StatusWarn />}>
                    <span class="absolute top-0.5 right-0.5">
                      <StatusWarn />
                    </span>
                  </Show>
                </Show>
              </button>
            )}
          </For>
        </div>
      </aside>
      <section class="flex-1 flex flex-col min-w-0 min-h-0">
        <div class="pt-4 px-4">
          <ContentFrame wide={rail()}>
            <div class="font-bold text-xl">
              {paneTitle()}
            </div>
            <Show when={paneDescription()}>
              {(description) => (
                <div class="text-fg-secondary text-md mt-1">
                  {description()}
                </div>
              )}
            </Show>
            <Show when={sectionIssues().length > 0}>
              <Callout tone="error" class="mt-4">
                <Icon name="alert-triangle" size={16} />
                <div>
                  <div class="font-semibold">
                    Fix {sectionIssues().length} validation issue{sectionIssues().length === 1 ? '' : 's'} before saving
                  </div>
                  <ul class="list-disc mt-1.5 mb-0 pl-4.5">
                    <For each={sectionIssues()}>
                      {(issue) => (
                        <li class="text-sm">{issue.message}</li>
                      )}
                    </For>
                  </ul>
                </div>
              </Callout>
            </Show>
          </ContentFrame>
        </div>
        <div class={['flex-1 overflow-auto p-4', rail() && 'flex flex-col']}>
          <ContentFrame
            wide={rail()}
            class={rail() ? 'flex-1 flex flex-col min-h-0' : undefined}
          >
            <Show
              when={section()}
              fallback={
                <Show
                  when={paneId() === 'workspace'}
                  fallback={
                    <Show
                      when={paneId() === 'statistics'}
                      fallback={
                        <Show
                          when={paneId() === 'updates'}
                          fallback={
                            <SalmonImportPanel
                              config={draft()}
                              onApply={(next) => markDirty(next)}
                              onNotify={props.onNotify}
                            />
                          }
                        >
                          <UpdatesPanel
                            result={props.update}
                            checking={props.updateChecking}
                            onCheck={props.onCheckUpdates}
                          />
                        </Show>
                      }
                    >
                      <StatisticsPanel stats={props.stats} />
                    </Show>
                  }
                >
                  <WorkspacePanel
                    workspace={draft().directories.workspace}
                    savedWorkspace={props.config.directories.workspace}
                    issue={issues().find(
                      (issue) => issue.section === 'directories' && issue.field === 'workspace'
                    )}
                    onChange={(workspace) => {
                      setIssues((prev) =>
                        prev.filter(
                          (i) => !(i.section === 'directories' && i.field === 'workspace')
                        )
                      )
                      const next = structuredClone(draft())
                      next.directories.workspace = workspace
                      markDirty(next)
                    }}
                    onNotify={props.onNotify}
                  />
                </Show>
              }
            >
              {(current) => (
                <SectionContent
                  section={current()}
                  draft={draft()}
                  issues={sectionIssues()}
                  saveAttempt={saveAttempt()}
                  revealed={revealed()}
                  onReveal={(key) => setRevealed((r) => ({ ...r, [key]: !r[key] }))}
                  onUpdate={(next) => {
                    const id = current().id
                    markDirty(next)
                    clearValidateTimer()
                    if (!issues().some((issue) => issue.section === id)) return
                    validateTimer = window.setTimeout(() => {
                      validateTimer = undefined
                      void window.gravlax.config.validate(next).then((fresh) => {
                        if (draft() !== next) return
                        setIssues((prev) => [
                          ...prev.filter((issue) => issue.section !== id),
                          ...fresh.filter((issue) => issue.section === id)
                        ])
                      })
                    }, 120)
                  }}
                />
              )}
            </Show>
          </ContentFrame>
        </div>
        <div class="flex items-center justify-between gap-3 py-3 px-4 border-t border-border bg-surface">
          <Show when={dirty()} fallback={<span />}>
            <Badge tone="warning">Unsaved changes</Badge>
          </Show>
          <div class="flex gap-2 items-center">
            <Show when={section()}>
              <Button variant="danger" onClick={() => setResetPrompt(true)}>
                Reset section
              </Button>
            </Show>
            <Button variant="ghost" onClick={() => void tryBack()}>
              Back
            </Button>
            <Button variant="primary" onClick={() => void save()}>
              Save
              <Kbd keys={['ctrl', 's']} platform={window.gravlax.platform} />
            </Button>
          </div>
        </div>
      </section>
      <Show when={leavePrompt()}>
        <Modal
          title="Unsaved settings"
          description="You have unsaved changes in this section."
          options={['Save & Exit', 'Discard']}
          defaultIndex={0}
          onChoose={async (index) => {
            setLeavePrompt(false)
            if (index === 0) {
              if (await save()) props.onBack()
              return
            }
            setDraft(structuredClone(props.config))
            setDirty(false)
            props.onBack()
          }}
        />
      </Show>
      <Show when={resetPrompt() && section()}>
        <Modal
          title="Reset section?"
          description="Restore this section to its default values. You still need to save to persist."
          options={['Reset', 'Cancel']}
          destructiveIndex={0}
          defaultIndex={1}
          onChoose={async (index) => {
            setResetPrompt(false)
            if (index !== 0) return
            clearValidateTimer()
            const current = section()
            if (!current) return
            const next = await window.gravlax.config.resetSection(current.id)
            setDraft(next)
            setDirty(true)
          }}
        />
      </Show>
      <Show when={workspaceChangePrompt()}>
        {(change) => (
          <Modal
            title="Change workspace folder?"
            description={`Gravlax will cancel active work and permanently delete ${formatByteSize(change().bytes)} from the old workspace at ${change().from}. Saved working copies will no longer be available to resume. Original release folders and files already sent to a torrent client or seedbox will not be deleted. The new workspace will be ${change().to}.`}
            options={['Change folder and clear old workspace', 'Cancel']}
            destructiveIndex={0}
            defaultIndex={1}
            onChoose={async (index) => {
              const pending = change()
              setWorkspaceChangePrompt(undefined)
              if (index === 0) await save(pending)
            }}
          />
        )}
      </Show>
    </div>
  )
}

function UpdatesPanel(props: {
  result: UpdateCheckResult | null
  checking: boolean
  onCheck: () => void
}) {
  const latestVersion = (): string =>
    props.result?.status === 'available' ? props.result.latestVersion : ''

  const openRelease = (): void => {
    const result = props.result
    if (result?.status !== 'available') return
    void window.gravlax.shell.openExternal(result.releaseUrl)
  }

  const message = (): string => {
    const result = props.result
    if (props.checking) return 'Checking for updates…'
    if (!result) return 'Check for the latest Gravlax release.'
    if (result.status === 'disabled') return 'Updates are checked in packaged releases.'
    if (result.status === 'up-to-date') return `Gravlax v${result.currentVersion} is up to date.`
    if (result.status === 'error') return 'Could not check for updates. Try again later.'
    return `Gravlax v${result.latestVersion} is available.`
  }

  return (
    <div class="flex flex-col gap-4">
      <Show when={props.result?.status === 'available'}>
        <Callout tone="info">
          <Icon name="download" size={16} />
          <div>
            <div class="font-semibold">Update available</div>
            <div class="mt-1">
              Download Gravlax v{latestVersion()}, then install it manually.
            </div>
          </div>
        </Callout>
      </Show>
      <div class="flex items-center justify-between gap-4 p-4 border border-border rounded-md bg-surface">
        <div>
          <div class="font-semibold">Version</div>
          <div class="text-fg-secondary text-sm mt-1">
            Installed: v{props.result?.currentVersion ?? '…'}
          </div>
          <div class="text-fg-secondary text-sm mt-1">
            {message()}
          </div>
        </div>
        <div class="flex gap-2 shrink-0">
          <Show when={props.result?.status === 'available'}>
            <Button variant="primary" onClick={openRelease}>
              Download latest release
            </Button>
          </Show>
          <Button variant="secondary" disabled={props.checking} onClick={props.onCheck}>
            Check for updates
          </Button>
        </div>
      </div>
    </div>
  )
}

function WorkspacePanel(props: {
  workspace: string
  savedWorkspace: string
  issue?: ValidationIssue
  onChange: (path: string) => void
  onNotify: (payload: NotifyPayload) => void
}) {
  const [info, setInfo] = createSignal<WorkspaceInfo>()
  const [clearPrompt, setClearPrompt] = createSignal(false)

  const refreshWorkspaceInfo = async (): Promise<void> => {
    try {
      setInfo(await window.gravlax.workspace.info())
    } catch (err) {
      props.onNotify({ level: 'error', message: `Could not read workspace: ${String(err)}` })
    }
  }

  createEffect(
    () => props.savedWorkspace,
    () => {
      void refreshWorkspaceInfo()
    }
  )

  const sizeLabel = (): string =>
    info() === undefined ? 'calculating…' : formatByteSize(info()!.size)

  return (
    <>
      <div class="flex flex-col gap-1.5 min-w-0 pb-5">
        <FieldLabel for="workspace-folder-input" emphasis="strong">
          Workspace folder
        </FieldLabel>
        <div class="flex gap-2">
          <Input
            id="workspace-folder-input"
            surface="surface"
            mono
            invalid={Boolean(props.issue)}
            class="flex-1"
            value={props.workspace}
            placeholder={info() ? `Default: ${info()!.defaultPath}` : 'Default app data folder'}
            onInput={(event) => props.onChange(event.currentTarget.value)}
            onKeyDown={blurOnEnter}
          />
          <Button
            variant="secondary"
            onClick={async () => {
              const path = await window.gravlax.dialog.pickDirectory()
              if (path) props.onChange(path)
            }}
          >
            Browse
          </Button>
          <Show when={props.workspace !== ''}>
            <Button variant="ghost" onClick={() => props.onChange('')}>
              Use default
            </Button>
          </Show>
        </div>
        <FieldError issue={props.issue} />
        <div class="text-sm leading-[1.4] text-fg-muted">
          Choose a new or empty folder used only by Gravlax. Leave empty to use the default folder.
        </div>
        <Show when={info()}>
          {(current) => (
            <div class="font-mono text-fg-secondary text-sm mt-0.5">
              Current: {current().effectivePath}
            </div>
          )}
        </Show>
      </div>
      <Divider />
      <div class="pt-5 mb-4">
        <div class="font-bold text-lg">
          Workspace cleanup
        </div>
        <div class="text-fg-secondary text-sm mt-1">
          Remove working files from the current workspace folder.
        </div>
      </div>
      <Show when={info() && !info()!.available}>
        <Callout tone="warning" class="mb-3">
          <Icon name="alert-triangle" size={16} />
          <div>{info()!.error ?? 'The workspace folder is not available.'}</div>
        </Callout>
      </Show>
      <Callout tone="warning">
        <Icon name="alert-triangle" size={16} />
        <div>
          <div class="font-semibold">Destructive action</div>
          <div>
            Clearing the workspace cancels active uploads and permanently removes local working copies,
            generated files, and saved upload state. You will not be able to resume those uploads. Your
            original release folders and files already sent to a torrent client or seedbox stay untouched.
          </div>
        </div>
      </Callout>
      <div class="flex items-center justify-between gap-4 py-4">
        <div>
          <div class="font-semibold">Clear workspace</div>
          <div class="text-fg-secondary text-sm mt-1">
            Permanently remove {sizeLabel()} of local workspace files.
          </div>
        </div>
        <Button
          variant="danger"
          onClick={() => setClearPrompt(true)}
          disabled={info() === undefined || !info()!.available}
        >
          Clear workspace
        </Button>
      </div>
      <Show when={clearPrompt()}>
        <Modal
          title="Clear workspace?"
          description={`This will cancel active uploads and permanently delete ${sizeLabel()} of local workspace files, including working copies, generated files, and saved upload state. You will not be able to resume those uploads. Original release folders and files already sent to a torrent client or seedbox will not be deleted.`}
          options={[`Clear workspace (${sizeLabel()})`, 'Cancel']}
          destructiveIndex={0}
          defaultIndex={1}
          onChoose={async (index) => {
            if (index === 0) {
              await window.gravlax.workspace.clear()
              await refreshWorkspaceInfo()
            }
            setClearPrompt(false)
          }}
        />
      </Show>
    </>
  )
}

function StatisticsPanel(props: { stats: UploadStats | null }) {
  const number = new Intl.NumberFormat()
  const trackerRows = (): Array<{ label: string; count: number }> => {
    const stats = props.stats
    return UPLOAD_TRACKER_IDS.map((id) => ({
      label: trackerName(id),
      count: stats?.trackers[id] ?? 0
    }))
  }
  const formatRows = (): Array<{ id: string; label: string; count: number }> => {
    const stats = props.stats
    return Object.entries(stats?.formats ?? {})
      .map(([id, count]) => ({ id, label: formatLabel(id), count }))
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
  }

  return (
    <Show when={props.stats} fallback={<div class="text-fg-muted">Loading statistics…</div>}>
      {(stats) => (
        <div class="flex flex-col gap-5">
          <div class="p-4 border border-border rounded-md bg-surface">
            <div class="text-fg-secondary text-sm">
              Total uploads
            </div>
            <div class="text-2xl font-bold mt-1">
              {number.format(totalUploads(stats()))}
            </div>
          </div>

          <StatsBreakdown title="By format" rows={formatRows()} empty="No formats uploaded yet." />
          <StatsBreakdown title="By tracker" rows={trackerRows()} />
        </div>
      )}
    </Show>
  )
}

function StatsBreakdown(props: {
  title: string
  rows: Array<{ label: string; count: number }>
  empty?: string
}) {
  const number = new Intl.NumberFormat()
  return (
    <div>
      <div class="font-semibold mb-2">{props.title}</div>
      <Show when={props.rows.length > 0} fallback={<div class="text-fg-muted">{props.empty}</div>}>
        <div class="border border-border rounded-md">
          <For each={props.rows}>
            {(row, index) => (
              <div
                class={[
                  'flex justify-between gap-4 py-2.5 px-3',
                  index() > 0 && 'border-t border-border'
                ]}
              >
                <span>{row.label}</span>
                <span class="font-mono text-fg-secondary">
                  {number.format(row.count)}
                </span>
              </div>
            )}
          </For>
        </div>
      </Show>
    </div>
  )
}

function formatLabel(id: string): string {
  if (id === 'source') return 'Source'
  const transcode = /^transcode-(.+)$/.exec(id)
  if (transcode) return `MP3 ${transcode[1]}`
  const downconvert = /^downconvert-(16|24)-(\d+)$/.exec(id)
  if (downconvert) {
    const bitDepth = downconvert[1]
    const sampleRate = Number(downconvert[2]) / 1000
    return `${bitDepth}-bit FLAC · ${sampleRate.toFixed(1)} kHz`
  }
  return id
}

function StatusWarn() {
  return <span class="text-error flex"><Icon name="alert-triangle" size={12} /></span>
}

function SectionContent(props: {
  section: ReturnType<typeof sections>[number]
  draft: Config
  issues: ValidationIssue[]
  saveAttempt: number
  revealed: Record<string, boolean>
  onReveal: (key: string) => void
  onUpdate: (next: Config) => void
}) {
  return (
    <Switch
      fallback={
        <div class="flex flex-col gap-5">
          <For each={props.section.fields}>
            {(field) => (
              <Show
                when={field.type === 'separator'}
                fallback={
                  <FieldRow
                    field={field}
                    value={fieldValue(props.draft, props.section.id, field)}
                    options={field.options ?? []}
                    issue={props.issues.find((i) => i.field === field.name)}
                    onChange={(value) =>
                      props.onUpdate(applyField(props.draft, props.section.id, field, value))
                    }
                    onPickPath={async () => {
                      const picked =
                        field.type === 'file'
                          ? await window.gravlax.dialog.pickFile({
                              filters:
                                window.gravlax.platform === 'win32'
                                  ? [
                                      { name: 'Executables', extensions: ['exe', 'com'] },
                                      { name: 'All files', extensions: ['*'] }
                                    ]
                                  : [{ name: 'All files', extensions: ['*'] }]
                            })
                          : await window.gravlax.dialog.pickDirectory()
                      if (picked) {
                        props.onUpdate(applyField(props.draft, props.section.id, field, picked))
                      }
                    }}
                  />
                }
              >
                <Divider />
              </Show>
            )}
          </For>
        </div>
      }
    >
      <Match when={props.section.id === 'torrentClient'}>
        <TorrentClientPanel
          config={props.draft.torrentClient}
          seedboxEnabled={props.draft.transfer.enabled}
          seedboxRemotePath={props.draft.transfer.remotePath}
          issues={props.issues}
          revealed={props.revealed}
          onReveal={(field) => props.onReveal(`torrentClient.${field}`)}
          onChange={(torrentClient) => props.onUpdate({ ...props.draft, torrentClient })}
        />
      </Match>
      <Match when={props.section.id === 'transfer'}>
        <SeedboxPanel
          config={props.draft.transfer}
          issues={props.issues}
          revealed={props.revealed}
          onReveal={(field) => props.onReveal(`transfer.${field}`)}
          onPickPrivateKey={() =>
            window.gravlax.dialog.pickFile({
              filters: [
                { name: 'Private keys', extensions: ['pem', 'key', 'ppk', ''] },
                { name: 'All files', extensions: ['*'] }
              ]
            })
          }
          onChange={(transfer) => props.onUpdate({ ...props.draft, transfer })}
        />
      </Match>
      <Match when={props.section.id === 'trackers'}>
        <TrackersPanel
          config={props.draft}
          issues={props.issues}
          revealed={props.revealed}
          onReveal={(field) => props.onReveal(`trackers.${field}`)}
          onChange={props.onUpdate}
        />
      </Match>
      <Match when={props.section.id === 'imageHosts'}>
        <ImageHostsPanel
          config={props.draft}
          issues={props.issues}
          revealed={props.revealed}
          onReveal={(field) => props.onReveal(`imageHosts.${field}`)}
          onChange={props.onUpdate}
        />
      </Match>
      <Match when={props.section.id === 'metadataProviders'}>
        <MetadataProvidersPanel
          config={props.draft.metadataProviders}
          issues={props.issues}
          revealed={props.revealed}
          onReveal={(field) => props.onReveal(`metadataProviders.${field}`)}
          onChange={(metadataProviders) => props.onUpdate({ ...props.draft, metadataProviders })}
        />
      </Match>
      <Match when={props.section.id === 'spectral'}>
        <SpectralsPanel
          config={props.draft}
          issues={props.issues}
          onChange={(spectral) => props.onUpdate({ ...props.draft, spectral })}
        />
      </Match>
      <Match when={props.section.id === 'naming'}>
        <FileNamingPanel
          config={props.draft.naming}
          issues={props.issues}
          onChange={(naming) => props.onUpdate({ ...props.draft, naming })}
        />
      </Match>
      <Match when={props.section.id === 'descriptions'}>
        <DescriptionTemplatePanel
          value={props.draft.descriptions}
          issues={props.issues}
          saveAttempt={props.saveAttempt}
          onChange={(descriptions) => props.onUpdate({ ...props.draft, descriptions })}
        />
      </Match>
    </Switch>
  )
}

function FieldRow(props: {
  field: FieldMetadata
  value: string
  options: string[]
  issue?: ValidationIssue
  onChange: (value: string | boolean) => void
  onPickPath: () => void
}) {
  const enumLabel = (value: string): string =>
    props.field.name === 'theme' && isThemePreference(value)
      ? `${value.charAt(0).toUpperCase()}${value.slice(1)}`
      : value

  return (
    <Show
      when={props.field.type !== 'bool'}
      fallback={
        <div>
          <ToggleField
            on={props.value === 'true'}
            label={props.field.label}
            description={props.field.description}
            onChange={(on) => props.onChange(on)}
          />
          <FieldError issue={props.issue} />
        </div>
      }
    >
      <Field
        label={props.field.label}
        compact={props.field.type === 'enum'}
        issue={props.issue}
        hint={props.field.description}
      >
        <Show
          when={props.field.type === 'enum'}
          fallback={
            <div class="flex gap-2">
              <Input
                surface="surface"
                mono
                invalid={Boolean(props.issue)}
                class="flex-1"
                value={props.value}
                placeholder={props.field.placeholder}
                onInput={(e) => props.onChange(e.currentTarget.value)}
                onKeyDown={blurOnEnter}
              />
              <Button variant="secondary" onClick={props.onPickPath}>
                Browse
              </Button>
            </div>
          }
        >
          <Select
            surface="surface"
            value={props.value}
            options={props.options}
            labelFor={enumLabel}
            class="w-full"
            onChange={(value) => props.onChange(value)}
          />
        </Show>
      </Field>
    </Show>
  )
}

function fieldValue(cfg: Config, section: SectionID, field: FieldMetadata): string {
  const sectionValue = cfg[section] as unknown as Record<string, unknown>
  const value = sectionValue[field.name]
  return value == null ? '' : String(value)
}

function applyField(
  cfg: Config,
  section: SectionID,
  field: FieldMetadata,
  value: string | boolean
): Config {
  const next = structuredClone(cfg)
  if (section === 'tools' && typeof value === 'string') value = value.trim()
  const target = next[section] as unknown as Record<string, unknown>
  target[field.name] = value
  return next
}
