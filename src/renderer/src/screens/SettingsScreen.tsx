import { For, Show, createEffect, createMemo, createSignal, onSettled, untrack } from 'solid-js'
import type { Config, FieldMetadata, NotifyPayload, SectionID, ValidationIssue } from '@shared/types/config'
import type { WorkspaceChange, WorkspaceInfo } from '@shared/ipc'
import { totalUploads, type UpdateCheckResult, type UploadStats } from '@shared/types'
import { UPLOAD_TRACKER_IDS, trackerName, type UploadTrackerId } from '@shared/trackers'
import { isThemePreference } from '@shared/theme'
import {
  enabledImageHostOptions,
  enabledSpectralImageHostOptions,
  sanitizeCoverImageHosts
} from '@shared/config/imageHosts'
import { sections } from '@shared/config/sections'
import { normalizeTrackerHosts } from '@shared/config/trackers'
import { hideSecrets, markSecrets } from '@shared/config/secrets'
import { normalizeTrackerHost } from '@shared/config/network'
import {
  descriptionTemplateName,
  listDescriptionTemplateIds
} from '@shared/upload/templates'
import { formatByteSize } from '@shared/format'
import { Modal } from '../components/Modal'
import { SalmonImportPanel } from './SalmonImportPanel'
import { Select } from '../components/Select'
import { Toggle } from '../components/Toggle'
import { ProviderIcon, providerFromFieldName } from '../components/ProviderIcon'
import { TrackerIcon, trackerIdFromFieldName } from '../components/TrackerIcon'
import { ImageHostIcon, imageHostIdFromFieldName } from '../components/ImageHostIcon'
import { blurOnEnter, hasPrimaryModifier } from '../keybinds'
import { Badge, Button, Callout, Divider, HelpTip, Icon, IconButton, Kbd, type IconName } from '../ui'
import { isWeb, openExternal, pickDirectory, pickFile } from '../host'
import { AccountPanel } from './AccountPanel'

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
const ACCOUNT_PANE = {
  id: 'account' as const,
  title: 'Account',
  description: 'Your password, the folders this server may use, and recent logins.'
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
  | typeof ACCOUNT_PANE.id

const SECTION_ICONS: Partial<Record<PaneID, IconName>> = {
  import: 'upload',
  workspace: 'trash-2',
  statistics: 'activity',
  updates: 'download',
  account: 'user',
  appearance: 'sun',
  directories: 'folder',
  tools: 'settings',
  trackers: 'globe',
  metadataProviders: 'music',
  imageHosts: 'image',
  torrentClient: 'download',
  transfer: 'external-link',
  naming: 'settings',
  spectral: 'activity',
  cleanup: 'trash-2',
  workflow: 'settings'
}

export function SettingsScreen(props: {
  config: Config
  /** Secret fields with a value. The config itself has them blank. */
  secretsSet: string[]
  stats: UploadStats | null
  update: UpdateCheckResult | null
  updateChecking: boolean
  onChange: (cfg: Config, secretsSet: string[], secretsChanged: boolean) => void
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
  const [leavePrompt, setLeavePrompt] = createSignal(false)
  const [resetPrompt, setResetPrompt] = createSignal(false)
  const [workspaceChangePrompt, setWorkspaceChangePrompt] = createSignal<WorkspaceChange>()
  const [revealed, setRevealed] = createSignal<Record<string, boolean>>({})
  /** Set secrets to empty on the next save. */
  const [cleared, setCleared] = createSignal<string[]>([])
  const secretSet = (key: string): boolean => props.secretsSet.includes(key) && !cleared().includes(key)
  const savedSecrets = (): string[] => props.secretsSet.filter((key) => !cleared().includes(key))
  /** The draft with set secrets marked, for choices that depend on them, such as the RED image host. */
  const draftWithSecrets = (): Config => markSecrets(draft(), savedSecrets())
  const [query, setQuery] = createSignal('')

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
          : paneId() === 'account'
            ? ACCOUNT_PANE.title
            : IMPORT_PANE.title)
  const paneDescription = (): string | undefined => {
    const current = section()
    if (current?.id === 'tools' && isWeb()) {
      return 'Set on the server with --sox, --flac, --metaflac and --lame. Empty finds the tool on PATH.'
    }
    if (current) return current.description
    if (paneId() === 'workspace') return WORKSPACE_PANE.description
    if (paneId() === 'statistics') return STATISTICS_PANE.description
    if (paneId() === 'updates') return UPDATES_PANE.description
    if (paneId() === 'account') return ACCOUNT_PANE.description
    return IMPORT_PANE.description
  }

  const panes = createMemo(() => {
    const q = query().trim().toLowerCase()
    const matchesPane = (
      pane:
        | typeof IMPORT_PANE
        | typeof WORKSPACE_PANE
        | typeof STATISTICS_PANE
        | typeof UPDATES_PANE
        | typeof ACCOUNT_PANE,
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
    const account = isWeb() ? [ACCOUNT_PANE] : []
    const matchesAccount = matchesPane(ACCOUNT_PANE, 'password log out logout login browse folders roots server')
    if (!q) return [...sections(), ...account, IMPORT_PANE, STATISTICS_PANE, WORKSPACE_PANE, UPDATES_PANE]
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
      ...(matchesAccount ? account : []),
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
    const normalized = normalizeTrackerHosts(draft())
    setDraft(normalized)
    const result = await window.gravlax.config.save(normalized, {
      ...(confirmedChange && { confirmWorkspaceChange: { from: confirmedChange.from, to: confirmedChange.to } }),
      clearSecrets: cleared()
    })
    if (!result.ok) {
      if (result.reason === 'workspace-reset-required') {
        setWorkspaceChangePrompt(result.change)
        setPaneId('workspace')
        return false
      }
      setIssues(result.issues)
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
    // Don't keep typed secrets around: show them as set instead.
    const typed = hideSecrets(normalized)
    const secretsSet = [...new Set([...savedSecrets(), ...typed.secretsSet])]
    const secretsChanged = cleared().length > 0 || typed.secretsSet.length > 0
    setDraft(typed.config)
    setCleared([])
    props.onChange(typed.config, secretsSet, secretsChanged)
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
    return () => window.removeEventListener('keydown', onKey)
  })

  return (
    <div style={{ display: 'flex', flex: 1, 'min-height': 0 }}>
      <aside
        style={{
          width: '240px',
          'border-right': '1px solid var(--border)',
          'background-color': 'var(--bg-surface)',
          padding: 'var(--space-4) var(--space-2)',
          display: 'flex',
          'flex-direction': 'column',
          gap: 'var(--space-3)',
          'min-height': 0
        }}
      >
        <div style={{ 'padding': '0 8px', display: 'flex', 'align-items': 'center', gap: '8px' }}>
          <div style={{ 'font-weight': 700, flex: 1 }}>Settings</div>
          <Show when={dirty()}>
            <Badge tone="warning">Unsaved</Badge>
          </Show>
        </div>
        <div style={{ position: 'relative', padding: '0 4px' }}>
          <span
            style={{
              position: 'absolute',
              left: '14px',
              top: '50%',
              transform: 'translateY(-50%)',
              color: 'var(--fg-muted)',
              display: 'flex'
            }}
          >
            <Icon name="search" size={14} />
          </span>
          <input
            type="search"
            placeholder="Search settings…"
            value={query()}
            onInput={(e) => setQuery(e.currentTarget.value)}
            style={{
              width: '100%',
              padding: '7px 10px 7px 32px',
              'font-size': 'var(--text-sm)'
            }}
          />
        </div>
        <div style={{ flex: 1, overflow: 'auto' }}>
          <For each={panes()}>
            {(s) => (
              <button
                type="button"
                onClick={() => setPaneId(s.id)}
                style={{
                  display: 'flex',
                  width: '100%',
                  'align-items': 'center',
                  gap: '8px',
                  'text-align': 'left',
                  padding: '8px 10px',
                  border: '1px solid transparent',
                  'border-radius': 'var(--radius-sm)',
                  background: s.id === paneId() ? 'var(--accent-dim)' : 'transparent',
                  color: s.id === paneId() ? 'var(--accent)' : 'var(--fg-primary)',
                  'font-weight': s.id === paneId() ? 600 : 400
                }}
              >
                <Icon name={SECTION_ICONS[s.id] ?? 'settings'} size={14} />
                <span style={{ flex: 1 }}>{s.title}</span>
                <Show when={issues().some((i) => i.section === s.id)}>
                  <StatusWarn />
                </Show>
              </button>
            )}
          </For>
        </div>
      </aside>
      <section
        style={{
          flex: 1,
          display: 'flex',
          'flex-direction': 'column',
          'min-width': 0,
          'min-height': 0
        }}
      >
        <div style={{ padding: 'var(--space-4) var(--space-4) 0' }}>
          <div class="content-frame">
            <div style={{ 'font-weight': 700, 'font-size': 'var(--text-xl)' }}>
              {paneTitle()}
            </div>
            <Show when={paneDescription()}>
              {(description) => (
                <div style={{ color: 'var(--fg-secondary)', 'font-size': 'var(--text-md)', 'margin-top': '4px' }}>
                  {description()}
                </div>
              )}
            </Show>
            <Show when={sectionIssues().length > 0}>
              <Callout tone="error" class="settings-validation-banner">
                <Icon name="alert-triangle" size={16} />
                <div>
                  <div style={{ 'font-weight': 600 }}>Fix {sectionIssues().length} validation issue{sectionIssues().length === 1 ? '' : 's'} before saving</div>
                  <ul style={{ margin: '6px 0 0', padding: '0 0 0 18px' }}>
                    <For each={sectionIssues()}>
                      {(issue) => (
                        <li style={{ 'font-size': 'var(--text-sm)' }}>{issue.message}</li>
                      )}
                    </For>
                  </ul>
                </div>
              </Callout>
            </Show>
          </div>
        </div>
        <div style={{ flex: 1, overflow: 'auto', padding: 'var(--space-4)' }}>
          <div class="content-frame">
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
                            <Show
                              when={paneId() === 'account'}
                              fallback={
                                <SalmonImportPanel
                                  config={draft()}
                                  secretsSet={savedSecrets()}
                                  onApply={(next) => markDirty(next)}
                                  onNotify={props.onNotify}
                                />
                              }
                            >
                              <AccountPanel onNotify={props.onNotify} />
                            </Show>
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
                <For each={current().fields}>
                  {(field) => (
                    <Show
                      when={field.type === 'separator'}
                      fallback={
                        <FieldRow
                          section={current().id}
                          field={field}
                          value={fieldValue(draft(), current().id, field)}
                          options={enumOptions(draftWithSecrets(), current().id, field)}
                          secretSet={secretSet(`${current().id}.${field.name}`)}
                          onClearSecret={() => {
                            setCleared((keys) => [...keys, `${current().id}.${field.name}`])
                            setDirty(true)
                          }}
                          issue={issues().find((i) => i.section === current().id && i.field === field.name)}
                          revealed={Boolean(revealed()[`${current().id}.${field.name}`])}
                          disabled={
                            (current().id === 'tools' && isWeb()) ||
                            // qBittorrent derives the location from the category
                            // under ATM. The stored value is left untouched so
                            // turning ATM back off restores what was typed.
                            (current().id === 'torrentClient' &&
                              field.name === 'savePath' &&
                              draft().torrentClient.useAutoTMM) ||
                            (current().id === 'torrentClient' &&
                              field.name === 'apiKey' &&
                              !draft().torrentClient.useApiKey) ||
                            (current().id === 'torrentClient' &&
                              (field.name === 'username' ||
                                field.name === 'password' ||
                                field.name === 'basicAuthUsername' ||
                                field.name === 'basicAuthPassword') &&
                              draft().torrentClient.useApiKey) ||
                            (current().id === 'naming' &&
                              field.name === 'variousArtistsTrackFileTemplate' &&
                              !draft().naming.useVariousArtistsTrackFileTemplate)
                          }
                          onReveal={() =>
                            setRevealed((r) => ({
                              ...r,
                              [`${current().id}.${field.name}`]: !r[`${current().id}.${field.name}`]
                            }))
                          }
                          onChange={async (value) => {
                            const next = await applyField(draft(), current().id, field, value)
                            markDirty(next)
                          }}
                          onBlur={async () => {
                            if (field.type !== 'host') return
                            const value = fieldValue(draft(), current().id, field)
                            const normalized = normalizeTrackerHost(value)
                            if (normalized === value) return
                            const next = await applyField(
                              draft(),
                              current().id,
                              field,
                              normalized
                            )
                            markDirty(next)
                          }}
                          onPickPath={async () => {
                            const path =
                              field.type === 'file'
                                ? await pickFile({
                                    filters:
                                      current().id === 'tools'
                                        ? window.gravlax.platform === 'win32'
                                          ? [
                                              { name: 'Executables', extensions: ['exe', 'com'] },
                                              { name: 'All files', extensions: ['*'] }
                                            ]
                                          : [{ name: 'All files', extensions: ['*'] }]
                                        : [
                                            { name: 'Private keys', extensions: ['pem', 'key', 'ppk', ''] },
                                            { name: 'All files', extensions: ['*'] }
                                          ]
                                  })
                                : await pickDirectory()
                            if (path) {
                              const next = await applyField(draft(), current().id, field, path)
                              markDirty(next)
                            }
                          }}
                        />
                      }
                    >
                      <Divider class="settings-sep" />
                    </Show>
                  )}
                </For>
              )}
            </Show>
          </div>
        </div>
        <div
          style={{
            display: 'flex',
            'align-items': 'center',
            'justify-content': 'space-between',
            gap: '12px',
            padding: '12px 16px',
            'border-top': '1px solid var(--border)',
            'background-color': 'var(--bg-surface)'
          }}
        >
          <Show when={dirty()} fallback={<span />}>
            <Badge tone="warning">Unsaved changes</Badge>
          </Show>
          <div style={{ display: 'flex', gap: '8px', 'align-items': 'center' }}>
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
            const current = section()
            if (!current) return
            const next = await window.gravlax.config.resetSection(current.id)
            setDraft(next)
            const secrets = props.secretsSet.filter((key) => key.startsWith(`${current.id}.`))
            setCleared((keys) => [...new Set([...keys, ...secrets])])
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
    openExternal(result.releaseUrl)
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
    <div style={{ display: 'flex', 'flex-direction': 'column', gap: 'var(--space-4)' }}>
      <Show when={props.result?.status === 'available'}>
        <Callout tone="info">
          <Icon name="download" size={16} />
          <div>
            <div style={{ 'font-weight': 600 }}>Update available</div>
            <div style={{ 'margin-top': '4px' }}>
                {isWeb()
                  ? `Gravlax v${latestVersion()} is out. Pull the new image or download the new server build.`
                  : `Download Gravlax v${latestVersion()}, then install it manually.`}
            </div>
          </div>
        </Callout>
      </Show>
      <div
        style={{
          display: 'flex',
          'align-items': 'center',
          'justify-content': 'space-between',
          gap: 'var(--space-4)',
          padding: 'var(--space-4)',
          border: '1px solid var(--border)',
          'border-radius': 'var(--radius-md)',
          'background-color': 'var(--bg-surface)'
        }}
      >
        <div>
          <div style={{ 'font-weight': 600 }}>Version</div>
          <div style={{ color: 'var(--fg-secondary)', 'font-size': 'var(--text-sm)', 'margin-top': '4px' }}>
            Installed: v{props.result?.currentVersion ?? '…'}
          </div>
          <div style={{ color: 'var(--fg-secondary)', 'font-size': 'var(--text-sm)', 'margin-top': '4px' }}>
            {message()}
          </div>
        </div>
        <div style={{ display: 'flex', gap: '8px', 'flex-shrink': 0 }}>
          <Show when={!isWeb() && props.result?.status === 'available'}>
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
      <div style={{ 'padding-bottom': 'var(--space-5)' }}>
        <div class="settings-field-label" style={{ 'margin-bottom': '6px' }}>
          Workspace folder
        </div>
        <div style={{ color: 'var(--fg-muted)', 'font-size': 'var(--text-sm)', 'margin-bottom': '8px' }}>
          Choose a new or empty folder used only by Gravlax. Leave this empty to use the default folder.
        </div>
        <div style={{ display: 'flex', gap: '8px' }}>
          <input
            class="mono"
            style={{ flex: 1 }}
            value={props.workspace}
            placeholder={info() ? `Default: ${info()!.defaultPath}` : 'Default app data folder'}
            onInput={(event) => props.onChange(event.currentTarget.value)}
            onKeyDown={blurOnEnter}
          />
          <Button
            variant="secondary"
            onClick={async () => {
              const path = await pickDirectory()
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
        <Show when={props.issue}>
          <div style={{ color: 'var(--error)', 'font-size': 'var(--text-sm)', 'margin-top': '6px' }}>
            {props.issue!.message}
          </div>
        </Show>
        <Show when={info()}>
          {(current) => (
            <div class="mono" style={{ color: 'var(--fg-secondary)', 'font-size': 'var(--text-sm)', 'margin-top': '8px' }}>
              Current: {current().effectivePath}
            </div>
          )}
        </Show>
      </div>
      <Divider />
      <div style={{ 'padding-top': 'var(--space-5)', 'margin-bottom': 'var(--space-4)' }}>
        <div style={{ 'font-weight': 700, 'font-size': 'var(--text-lg)' }}>
          Workspace cleanup
        </div>
        <div
          style={{
            color: 'var(--fg-secondary)',
            'font-size': 'var(--text-sm)',
            'margin-top': '4px'
          }}
        >
          Remove working files from the current workspace folder.
        </div>
      </div>
      <Show when={info() && !info()!.available}>
        <Callout tone="warning">
          <Icon name="alert-triangle" size={16} />
          <div>{info()!.error ?? 'The workspace folder is not available.'}</div>
        </Callout>
      </Show>
      <Callout tone="warning">
        <Icon name="alert-triangle" size={16} />
        <div>
          <div style={{ 'font-weight': 600 }}>Destructive action</div>
          <div>
            Clearing the workspace cancels active uploads and permanently removes local working copies,
            generated files, and saved upload state. You will not be able to resume those uploads. Your
            original release folders and files already sent to a torrent client or seedbox stay untouched.
          </div>
        </div>
      </Callout>
      <div
        style={{
          display: 'flex',
          'align-items': 'center',
          'justify-content': 'space-between',
          gap: 'var(--space-4)',
          padding: 'var(--space-4) 0'
        }}
      >
        <div>
          <div style={{ 'font-weight': 600 }}>Clear workspace</div>
          <div style={{ color: 'var(--fg-secondary)', 'font-size': 'var(--text-sm)', 'margin-top': '4px' }}>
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
    <Show when={props.stats} fallback={<div style={{ color: 'var(--fg-muted)' }}>Loading statistics…</div>}>
      {(stats) => (
        <div style={{ display: 'flex', 'flex-direction': 'column', gap: 'var(--space-5)' }}>
          <div
            style={{
              padding: 'var(--space-4)',
              border: '1px solid var(--border)',
              'border-radius': 'var(--radius-md)',
              'background-color': 'var(--bg-surface)'
            }}
          >
            <div style={{ color: 'var(--fg-secondary)', 'font-size': 'var(--text-sm)' }}>
              Total uploads
            </div>
            <div style={{ 'font-size': 'var(--text-2xl)', 'font-weight': 700, 'margin-top': '4px' }}>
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
      <div style={{ 'font-weight': 600, 'margin-bottom': '8px' }}>{props.title}</div>
      <Show when={props.rows.length > 0} fallback={<div style={{ color: 'var(--fg-muted)' }}>{props.empty}</div>}>
        <div style={{ border: '1px solid var(--border)', 'border-radius': 'var(--radius-md)' }}>
          <For each={props.rows}>
            {(row, index) => (
              <div
                style={{
                  display: 'flex',
                  'justify-content': 'space-between',
                  gap: 'var(--space-4)',
                  padding: '10px var(--space-3)',
                  'border-top': index() === 0 ? '0' : '1px solid var(--border)'
                }}
              >
                <span>{row.label}</span>
                <span class="mono" style={{ color: 'var(--fg-secondary)' }}>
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
  return <span style={{ color: 'var(--error)', display: 'flex' }}><Icon name="alert-triangle" size={12} /></span>
}

function FieldRow(props: {
  section: SectionID
  field: FieldMetadata
  value: string
  options: string[]
  issue?: ValidationIssue
  revealed: boolean
  /** A secret with a saved value, which the UI never sees. */
  secretSet: boolean
  disabled?: boolean
  onReveal: () => void
  onClearSecret: () => void
  onChange: (value: string | boolean | number) => void
  onBlur: () => void
  onPickPath: () => void
}) {
  const label = (): string => {
    if (props.field.name.startsWith('thesungod.')) {
      return props.field.label.replace('thesungod', 'Ra (thesungod)')
    }
    return props.field.label
  }

  const enumLabel = (value: string): string => {
    if (props.field.name === 'theme') {
      if (isThemePreference(value)) return `${value.charAt(0).toUpperCase()}${value.slice(1)}`
    }
    if (props.field.name === 'albumDescriptionTemplateId') {
      return descriptionTemplateName(value)
    }
    return value
  }

  const trackerId = (): ReturnType<typeof trackerIdFromFieldName> => {
    if (props.section !== 'trackers' || !props.field.name.endsWith('.enabled')) return null
    return trackerIdFromFieldName(props.field.name)
  }

  const providerName = (): string | null => {
    if (props.section !== 'metadataProviders') return null
    const name = props.field.name
    if (!name.endsWith('.enabled')) return null
    return providerFromFieldName(name)
  }

  const imageHostId = (): ReturnType<typeof imageHostIdFromFieldName> => {
    if (props.section !== 'imageHosts' || !props.field.name.endsWith('.enabled')) return null
    return imageHostIdFromFieldName(props.field.name)
  }

  const inlineIconToggle = (): boolean =>
    props.field.type === 'bool' &&
    (trackerId() != null || providerName() != null || imageHostId() != null)

  return (
    <div
      id={props.section === 'trackers' && props.field.name.endsWith('.enabled')
        ? `settings-tracker-${props.field.name.split('.')[0]}`
        : undefined}
      style={{ 'margin-bottom': '18px' }}
    >
      <div
        style={{
          display: 'flex',
          'align-items': 'center',
          gap: '8px',
          'margin-bottom': inlineIconToggle() ? '0' : '6px'
        }}
      >
        <Show when={props.issue}>
          <span style={{ color: 'var(--error)', display: 'flex' }}>
            <Icon name="alert-triangle" size={13} />
          </span>
        </Show>
        <label class="settings-field-label">
          <Show when={trackerId()}>
            {(id) => <TrackerIcon trackerId={id()} size={16} />}
          </Show>
          <Show when={providerName()}>
            {(name) => <ProviderIcon provider={name()} size={16} />}
          </Show>
          <Show when={imageHostId()}>
            {(id) => <ImageHostIcon imageHostId={id()} size={16} />}
          </Show>
          <span>{label()}</span>
        </label>
        <Show when={props.field.help}>
          {(help) => <HelpTip text={help()} />}
        </Show>
        <Show when={inlineIconToggle()}>
          <Toggle
            on={props.value === 'true'}
            label={label()}
            disabled={props.disabled}
            onChange={(on) => props.onChange(on)}
          />
        </Show>
      </div>
      <Show when={props.field.description}>
        <div style={{ color: 'var(--fg-muted)', 'font-size': 'var(--text-sm)', 'margin-bottom': '8px' }}>
          {props.field.description}
        </div>
      </Show>
      <Show when={props.field.type === 'bool' && !inlineIconToggle()}>
        <Toggle
          on={props.value === 'true'}
          label={label()}
          disabled={props.disabled}
          onChange={(on) => props.onChange(on)}
        />
      </Show>
      <Show when={props.field.type === 'enum'}>
        <Select
          value={props.value}
          options={props.options}
          labelFor={enumLabel}
          onChange={(value) => props.onChange(value)}
        />
      </Show>
      <Show when={props.field.type === 'path' || props.field.type === 'file'}>
        <div style={{ display: 'flex', gap: '8px' }}>
          <input
            class="mono"
            style={{ flex: 1 }}
            value={props.value}
            placeholder={props.field.placeholder}
            disabled={props.disabled}
            onInput={(e) => props.onChange(e.currentTarget.value)}
            onKeyDown={blurOnEnter}
          />
          <Button variant="secondary" disabled={props.disabled} onClick={props.onPickPath}>
            Browse
          </Button>
        </div>
      </Show>
      <Show
        when={
          props.field.type === 'string' ||
          props.field.type === 'url' ||
          props.field.type === 'number'
        }
      >
        <div style={{ display: 'flex', gap: '8px', 'align-items': 'center' }}>
          <input
            class="mono"
            style={{ flex: 1 }}
            type={
              props.field.sensitive && !props.revealed
                ? 'password'
                : props.field.type === 'number'
                  ? 'number'
                  : 'text'
            }
            value={props.value}
            placeholder={props.secretSet ? 'Set, type to replace' : props.field.placeholder}
            disabled={props.disabled}
            onInput={(e) =>
              props.onChange(
                props.field.type === 'number' ? Number(e.currentTarget.value) : e.currentTarget.value
              )
            }
            onKeyDown={blurOnEnter}
          />
          <Show when={props.field.sensitive}>
            <IconButton
              icon={props.revealed ? 'eye-off' : 'eye'}
              label={props.revealed ? 'Hide' : 'Reveal'}
              disabled={props.disabled}
              onClick={props.onReveal}
            />
          </Show>
          <Show when={props.secretSet && props.value === ''}>
            <IconButton icon="x" label="Clear" disabled={props.disabled} onClick={props.onClearSecret} />
          </Show>
        </div>
      </Show>
      <Show when={props.field.type === 'host'}>
        <div class="settings-host-field">
          <span class="mono">https://</span>
          <input
            class="mono"
            value={props.value}
            placeholder={props.field.placeholder}
            disabled={props.disabled}
            onInput={(e) => props.onChange(e.currentTarget.value)}
            onKeyDown={blurOnEnter}
            onBlur={props.onBlur}
          />
        </div>
      </Show>
      <Show when={props.issue}>
        <div style={{ color: 'var(--error)', 'font-size': 'var(--text-sm)', 'margin-top': '6px' }}>
          {props.issue!.message}
        </div>
      </Show>
    </div>
  )
}

function enumOptions(cfg: Config, section: SectionID, field: FieldMetadata): string[] {
  if (section === 'spectral' && field.name === 'imageHost') {
    return enabledSpectralImageHostOptions(cfg)
  }
  if (section === 'trackers' && field.name.endsWith('.coverImageHost')) {
    return enabledImageHostOptions(cfg)
  }
  if (section === 'naming' && field.name === 'albumDescriptionTemplateId') {
    return listDescriptionTemplateIds()
  }
  return field.options ?? []
}

function fieldValue(cfg: Config, section: SectionID, field: FieldMetadata): string {
  const sectionValue = cfg[section] as unknown as Record<string, unknown>
  if (field.name.includes('.')) {
    const [group, key] = field.name.split('.')
    const nested = sectionValue[group!] as Record<string, unknown> | undefined
    const value = nested?.[key!]
    return value == null ? '' : String(value)
  }
  if (section === 'spectral' && field.name === 'defaultSpectralIdsForLossy') {
    return String(
      (cfg.spectral as { defaultSpectralIdsForLossyMasters: string }).defaultSpectralIdsForLossyMasters ??
        ''
    )
  }
  const value = sectionValue[field.name]
  return value == null ? '' : String(value)
}

async function applyField(
  cfg: Config,
  section: SectionID,
  field: FieldMetadata,
  value: string | boolean | number
): Promise<Config> {
  const next = structuredClone(cfg)
  if (section === 'tools' && typeof value === 'string') value = value.trim()
  const target = next[section] as unknown as Record<string, unknown>
  if (field.name.includes('.')) {
    const [group, key] = field.name.split('.')
    const nested = { ...(target[group!] as Record<string, unknown>) }
    nested[key!] = value
    target[group!] = nested
    if (section === 'trackers' || section === 'imageHosts') {
      sanitizeCoverImageHosts(next)
    }
    return next
  }
  if (section === 'spectral' && field.name === 'defaultSpectralIdsForLossy') {
    ;(next.spectral as { defaultSpectralIdsForLossyMasters: string }).defaultSpectralIdsForLossyMasters =
      String(value)
    return next
  }
  target[field.name] = value
  return next
}
