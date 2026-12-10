import { Errored, Show, createEffect, createSignal, createStore, onSettled, reconcile } from 'solid-js'
import type {
  HealthResult,
  NotifyPayload,
  UploadFlowStateJSON,
  UploadStartEntries,
  UploadStartResumeEntry,
  UploadedReleaseRecord,
  UpdateCheckResult
} from '@shared/types'
import { totalUploads } from '@shared/types'
import type { Config } from '@shared/types/config'
import type { UploadTrackerId } from '@shared/trackers'
import type { UploadStats } from '@shared/types/stats'
import { activeBackgroundTasks, UPLOAD_STEPS } from '@shared/upload/stepGating'
import { validateToolHealth } from '@shared/upload/validation'
import { isLightTheme } from '@shared/theme'
import { StatusBar, summarizeHealth } from './components/StatusBar'
import { TaskWidget } from './components/TaskWidget'
import { UploadScreen } from './screens/upload/UploadScreen'
import { UploadStartMenu, UploadedSummary } from './screens/upload/UploadStartMenu'
import { SettingsScreen } from './screens/SettingsScreen'
import { HealthcheckScreen } from './screens/HealthcheckScreen'
import { useTheme } from './theme/useTheme'
import { Button, Callout, Icon, ToastStack, type IconName, type ToastItem } from './ui'
import gravlaxLogo from './assets/gravlax-logo.svg'

/** Settings sections that some health row depends on. */
const HEALTH_SETTINGS = [
  'trackers',
  'tools',
  'metadataProviders',
  'imageHosts',
  'torrentClient',
  'transfer'
] as const satisfies readonly (keyof Config)[]

type Screen = 'upload' | 'settings' | 'health'
type UploadView =
  | { kind: 'menu' }
  | { kind: 'flow' }
  | { kind: 'uploaded'; entry: UploadedReleaseRecord }

export default function App() {
  const [screen, setScreen] = createSignal<Screen>('upload')
  // A store, so each snapshot only notifies readers of the fields that changed.
  const [upload, setUpload] = createStore<{ state: UploadFlowStateJSON | null }>({ state: null })
  const state = () => upload.state
  // The last state event as sent. The step gates read nearly all of it, so they
  // read this one plain value instead of hundreds of store fields.
  const [stateEvent, setStateEvent] = createSignal<UploadFlowStateJSON | null>(null)
  const setState = (next: UploadFlowStateJSON): void => {
    setStateEvent(next)
    setUpload((draft) => {
      if (draft.state) reconcile(next, 'id')(draft.state)
      else draft.state = next
    })
  }
  const [config, setConfig] = createSignal<Config | null>(null)
  const [stats, setStats] = createSignal<UploadStats | null>(null)
  const [health, setHealth] = createSignal<HealthResult | null>(null)
  const [healthLoading, setHealthLoading] = createSignal(false)
  const [settingsFromUpload, setSettingsFromUpload] = createSignal(false)
  const [settingsInitialPane, setSettingsInitialPane] = createSignal<'trackers' | undefined>()
  const [settingsTrackerId, setSettingsTrackerId] = createSignal<UploadTrackerId | undefined>()
  const [toasts, setToasts] = createSignal<ToastItem[]>([])
  const [uploadView, setUploadView] = createSignal<UploadView>({ kind: 'menu' })
  const [start, setStart] = createStore<{ entries: UploadStartEntries | null }>({ entries: null })
  const startEntries = () => start.entries
  const [startLoading, setStartLoading] = createSignal(false)
  const [update, setUpdate] = createSignal<UpdateCheckResult | null>(null)
  const [updateChecking, setUpdateChecking] = createSignal(false)
  let toastTimers = new Map<number, number>()
  let toastSeq = 0
  let healthRequestSeq = 0
  let appliedHealthRunId = 0
  let waitingForNewHealthRun = false

  const theme = useTheme(() => config()?.appearance.theme ?? 'system')

  const loadStartEntries = async (): Promise<void> => {
    setStartLoading(true)
    try {
      const next = await window.gravlax.upload.listStartEntries()
      // Reconcile so a reload keeps the rows that did not change.
      setStart((draft) => {
        if (draft.entries) reconcile(next, startEntryKey)(draft.entries)
        else draft.entries = next
      })
    } catch (err) {
      showToast({ level: 'error', message: `Could not load uploads: ${String(err)}` })
    } finally {
      setStartLoading(false)
    }
  }

  const openUploadMenu = (): void => {
    setSettingsFromUpload(false)
    setScreen('upload')
    setUploadView({ kind: 'menu' })
    void loadStartEntries()
  }

  const openTrackerSettings = (id: UploadTrackerId): void => {
    setSettingsFromUpload(true)
    setSettingsInitialPane('trackers')
    setSettingsTrackerId(id)
    setScreen('settings')
  }

  const leaveSettings = (): void => {
    if (settingsFromUpload()) {
      setSettingsFromUpload(false)
      setScreen('upload')
    } else openUploadMenu()
  }

  const applyHealth = (result: HealthResult): boolean => {
    if (waitingForNewHealthRun && result.runId <= appliedHealthRunId) return false
    if (result.runId < appliedHealthRunId) return false
    waitingForNewHealthRun = false
    appliedHealthRunId = result.runId
    setHealth(result)
    return true
  }

  const refreshHealth = async (
    source: 'startup' | 'settings-save' | 'manual' = 'manual'
  ): Promise<void> => {
    const requestSeq = ++healthRequestSeq
    waitingForNewHealthRun = true
    setHealthLoading(true)
    // A settings save re-checks only the rows it affects; the main process marks those.
    if (source !== 'settings-save') {
      setHealth((prev) => {
        if (!prev) return prev
        return {
          ...prev,
          overview: 'Checking dependencies…',
          rows: prev.rows.map((row) =>
            row.status === 'disabled' ? row : { ...row, status: 'checking', detail: 'Checking…' }
          )
        }
      })
    }
    try {
      const next = await window.gravlax.health.refresh(source)
      if (requestSeq === healthRequestSeq) applyHealth(next)
    } finally {
      if (requestSeq === healthRequestSeq) setHealthLoading(false)
    }
  }

  const checkForUpdates = async (announce = false): Promise<void> => {
    setUpdateChecking(true)
    try {
      const result = await window.gravlax.updates.check()
      setUpdate(result)
      if (announce && result.status === 'available') {
        showToast({
          level: 'info',
          message: `Gravlax v${result.latestVersion} is available. Open Settings to update.`
        })
      }
    } finally {
      setUpdateChecking(false)
    }
  }

  const toggleTheme = async (): Promise<void> => {
    const cfg = config()
    if (!cfg) return
    const nextTheme = isLightTheme(theme()) ? 'dark' : 'light'
    const next: Config = {
      ...cfg,
      appearance: { ...cfg.appearance, theme: nextTheme }
    }
    const result = await window.gravlax.config.save(next)
    if (result.ok) setConfig(next)
  }

  const onConfigChange = (next: Config): void => {
    const previous = config()
    const healthSettingsChanged = HEALTH_SETTINGS.some(
      (section) => JSON.stringify(previous?.[section]) !== JSON.stringify(next[section])
    )
    setConfig(next)
    if (uploadView().kind === 'menu') void loadStartEntries()
    if (healthSettingsChanged) void refreshHealth('settings-save')
  }

  const toolsBlockedReason = (): string | null => validateToolHealth(health()?.rows)

  const showToast = (payload: NotifyPayload): void => {
    const id = ++toastSeq
    setToasts((prev) => [...prev, { ...payload, id }].slice(-3))
    const duration = payload.durationMs ?? 4000
    if (duration > 0) {
      const timer = window.setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id))
        toastTimers.delete(id)
      }, duration)
      toastTimers.set(id, timer)
    }
  }

  const refuseToolsBlocked = (): boolean => {
    const reason = toolsBlockedReason()
    if (!reason) return false
    showToast({ level: 'error', message: reason })
    return true
  }

  const dismissToast = (id: number): void => {
    const timer = toastTimers.get(id)
    if (timer) window.clearTimeout(timer)
    toastTimers.delete(id)
    setToasts((prev) => prev.filter((t) => t.id !== id))
  }

  onSettled(() => {
    let disposed = false
    const offs = [
      window.gravlax.health.onUpdate((result) => {
        applyHealth(result)
      })
    ]
    void (async () => {
      const config = await window.gravlax.config.load()
      if (disposed) return
      setConfig(config)
      const stats = await window.gravlax.stats.load()
      if (disposed) return
      setStats(stats)
      const flowState = await window.gravlax.upload.getState()
      if (disposed) return
      setState(flowState)
      await loadStartEntries()
      if (disposed) return
      void refreshHealth('startup')
      void checkForUpdates(true)
      offs.push(
        window.gravlax.upload.onState(setState),
        window.gravlax.upload.onNotify(showToast),
        window.gravlax.stats.onChange(setStats)
      )
    })()
    return () => {
      disposed = true
      for (const off of offs) off()
      for (const timer of toastTimers.values()) window.clearTimeout(timer)
      void window.gravlax.upload.cancel()
    }
  })

  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key === 'Escape') {
      if (screen() === 'health') {
        openUploadMenu()
        event.preventDefault()
      } else if (screen() === 'upload' && uploadView().kind !== 'menu') {
        openUploadMenu()
        event.preventDefault()
      }
    }
  }

  onSettled(() => {
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  })

  const jumpToTaskStep = (stepId: string): void => {
    if (refuseToolsBlocked()) return
    setScreen('upload')
    setUploadView({ kind: 'flow' })
    const index = UPLOAD_STEPS.find((step) => step.id === stepId)?.index
    if (index != null) void window.gravlax.upload.setCurrentStep(index)
  }

  const sidebarTasks = (uploadState: UploadFlowStateJSON) => {
    const tasks = activeBackgroundTasks(uploadState.background.tasks)
    if (screen() !== 'upload' || uploadView().kind !== 'flow') return tasks
    const currentStep = UPLOAD_STEPS[uploadState.currentStep]?.id
    return tasks.filter((task) => task.step !== currentStep || task.id === 'metadata')
  }

  const samePath = (a: string, b: string): boolean => {
    const clean = (path: string) => path.replace(/\\/g, '/').replace(/\/+$/, '')
    return clean(a) === clean(b)
  }

  const startNew = (path: string): void => {
    if (refuseToolsBlocked()) return
    setScreen('upload')
    setUploadView({ kind: 'flow' })
    void window.gravlax.upload.startNew(path).catch((err) => {
      showToast({ level: 'error', message: `Could not start upload: ${String(err)}` })
      openUploadMenu()
    })
  }

  const openPath = (path: string): void => {
    const entries = startEntries()
    const resume = entries?.resumeEntries.find((entry) => samePath(entry.sourcePath, path))
    if (resume) {
      void resumeUpload(resume)
      return
    }
    const uploaded = entries?.uploadedEntries.find((entry) => samePath(entry.sourcePath, path))
    if (uploaded) {
      setUploadView({ kind: 'uploaded', entry: uploaded })
      return
    }
    startNew(path)
  }

  const resumeUpload = async (entry: UploadStartResumeEntry): Promise<void> => {
    if (refuseToolsBlocked()) return
    setStartLoading(true)
    try {
      await window.gravlax.upload.resume(entry.workspacePath)
      setScreen('upload')
      setUploadView({ kind: 'flow' })
    } catch (err) {
      showToast({ level: 'error', message: `Could not resume upload: ${String(err)}` })
      await loadStartEntries()
    } finally {
      setStartLoading(false)
    }
  }

  const removeResume = async (entry: UploadStartResumeEntry): Promise<void> => {
    setStartLoading(true)
    try {
      await window.gravlax.upload.removeResume(entry.workspacePath)
      await loadStartEntries()
    } catch (err) {
      showToast({ level: 'error', message: `Could not remove upload: ${String(err)}` })
      await loadStartEntries()
    } finally {
      setStartLoading(false)
    }
  }

  createEffect(
    () => ({ reason: toolsBlockedReason(), view: uploadView().kind }),
    ({ reason, view }) => {
      if (!reason || reason === 'Waiting for tool health checks to finish.') return
      if (view === 'flow') openUploadMenu()
    }
  )

  return (
    <div
      class={[
        'flex flex-col h-full',
        { 'app-shell-native-titlebar': window.gravlax.platform !== 'darwin' }
      ]}
    >
      <Show when={window.gravlax.platform === 'darwin'}>
        <div class="h-(--titlebar-height) shrink-0 bg-surface border-b border-border app-drag" />
      </Show>
      <div class="flex flex-1 min-h-0">
        <nav class="app-no-drag w-(--sidebar-width) bg-surface border-r border-border flex flex-col">
          <div class="flex flex-1 min-h-0 flex-col gap-1 p-3">
            <div class="flex items-center gap-2 font-sans font-extrabold text-[18px] tracking-[0.1em] mb-3 pl-2">
              <img
                src={gravlaxLogo}
                alt=""
                width={24}
                height={24}
                class="block -translate-y-px"
              />
              GRAVLAX
            </div>
            <NavButton
              active={screen() === 'upload'}
              icon="upload"
              onClick={openUploadMenu}
            >
              Upload
            </NavButton>
            <NavButton
              active={screen() === 'settings'}
              icon="settings"
              onClick={() => {
                setSettingsFromUpload(false)
                setSettingsInitialPane(undefined)
                setSettingsTrackerId(undefined)
                setScreen('settings')
              }}
            >
              Settings
            </NavButton>
            <NavButton
              active={screen() === 'health'}
              icon="activity"
              onClick={() => setScreen('health')}
            >
              Healthchecks
            </NavButton>
            <div class="flex-1" />
          </div>
          <Show when={state()}>
            {(s) => (
              <TaskWidget
                compact
                tasks={sidebarTasks(s())}
                onJump={jumpToTaskStep}
              />
            )}
          </Show>
        </nav>
        <main class="app-no-drag flex-1 min-w-0 flex flex-col">
          <Errored
            fallback={(error, reset) => (
              <div class="flex flex-col items-start gap-3 p-5">
                <Callout tone="error">Something went wrong: {String(error())}</Callout>
                <Button onClick={reset}>Try again</Button>
              </div>
            )}
          >
            <Show when={screen() === 'upload' && state() && config()}>
              <Show when={uploadView().kind === 'menu'}>
                <UploadStartMenu
                  entries={startEntries()}
                  loading={startLoading()}
                  toolsBlockedReason={toolsBlockedReason()}
                  onRefresh={() => void loadStartEntries()}
                  onOpenPath={openPath}
                  onResume={(entry) => void resumeUpload(entry)}
                  onRestart={(entry) => startNew(entry.sourcePath)}
                  onRemove={(entry) => void removeResume(entry)}
                  onUploaded={(entry) => setUploadView({ kind: 'uploaded', entry })}
                  onOpenHealth={() => setScreen('health')}
                />
              </Show>
              <Show when={uploadView().kind === 'flow'}>
                <UploadScreen
                  state={state()!}
                  stateEvent={stateEvent()!}
                  config={config()!}
                  health={health()}
                  healthLoading={healthLoading()}
                  onExit={openUploadMenu}
                  onOpenTrackerSettings={openTrackerSettings}
                  onNotify={showToast}
                />
              </Show>
              <Show when={uploadView().kind === 'uploaded'}>
                <UploadedSummary
                  entry={(uploadView() as { kind: 'uploaded'; entry: UploadedReleaseRecord }).entry}
                  onBack={openUploadMenu}
                />
              </Show>
            </Show>
            <Show when={screen() === 'settings' && config()}>
              <SettingsScreen
                config={config()!}
                stats={stats()}
                update={update()}
                updateChecking={updateChecking()}
                onChange={onConfigChange}
                initialPane={settingsInitialPane()}
                initialTrackerId={settingsTrackerId()}
                onBack={leaveSettings}
                onNotify={showToast}
                onCheckUpdates={() => void checkForUpdates()}
              />
            </Show>
            <Show when={screen() === 'health'}>
              <HealthcheckScreen
                result={health()}
                loading={healthLoading()}
                onRefresh={() => void refreshHealth('manual')}
              />
            </Show>
          </Errored>
        </main>
      </div>
      <StatusBar
        theme={theme()}
        onToggleTheme={() => void toggleTheme()}
        health={summarizeHealth(health(), healthLoading())}
        onOpenHealth={() => setScreen('health')}
        uploadState={state()}
        uploadCount={stats() ? totalUploads(stats()!) : 0}
      />
      <ToastStack items={toasts()} onDismiss={dismissToast} />
    </div>
  )
}

function startEntryKey(item: { kind?: string; sourcePath?: string; workspacePath?: string; completedAt?: number }) {
  if (item.kind === 'resume') return item.workspacePath
  if (item.kind === 'uploaded') return `${item.sourcePath}:${item.completedAt}`
  return item.kind === 'new' ? item.sourcePath : undefined
}

function NavButton(props: {
  active: boolean
  icon: IconName
  onClick: () => void
  children: string
}) {
  return (
    <button
      type="button"
      aria-current={props.active ? 'page' : undefined}
      onClick={props.onClick}
      class={[
        'flex items-center gap-2 text-left border border-transparent rounded-sm py-2 px-2.5 transition-colors duration-120 ease-snappy',
        props.active
          ? 'bg-accent text-accent-fg'
          : 'bg-transparent text-fg hover:bg-hover'
      ]}
    >
      <Icon name={props.icon} size={15} />
      {props.children}
    </button>
  )
}
