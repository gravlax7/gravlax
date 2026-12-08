import type { HealthResult, UploadFlowStateJSON } from '@shared/types'
import { isLightTheme, type ResolvedTheme } from '@shared/theme'
import { UPLOAD_STEPS } from '@shared/upload/stepGating'
import { Icon, IconButton, type IconName } from '../ui'

export type HealthOverall = {
  label: string
  tone: 'muted' | 'success' | 'warning' | 'error'
  icon: IconName
}

const HEALTH_TONE_CLASS: Record<HealthOverall['tone'], string> = {
  muted: 'text-fg-muted',
  success: 'text-success',
  warning: 'text-warning',
  error: 'text-error'
}

export function summarizeHealth(result: HealthResult | null, loading: boolean): HealthOverall {
  if (loading || result?.rows.some((row) => row.status === 'checking')) {
    return { label: 'Checking…', tone: 'muted', icon: 'activity' }
  }
  if (!result) {
    return { label: 'Health unknown', tone: 'muted', icon: 'activity' }
  }
  if (result.overview === 'Ready to upload.') {
    return { label: 'Ready', tone: 'success', icon: 'check' }
  }
  const hasHardFailure = result.rows.some((row) => {
    if (row.status === 'failing') return true
    if (row.status === 'missing' && !row.detail?.includes('(optional)')) return true
    return false
  })
  if (hasHardFailure) {
    return { label: 'Not ready', tone: 'error', icon: 'alert-triangle' }
  }
  return { label: 'Not ready', tone: 'warning', icon: 'alert-triangle' }
}

export function StatusBar(props: {
  theme: ResolvedTheme
  onToggleTheme: () => void
  health: HealthOverall
  onOpenHealth: () => void
  uploadState?: UploadFlowStateJSON | null
  uploadCount: number
}) {
  const stepLabel = (): string | null => {
    const state = props.uploadState
    if (!state) return null
    if (!state.draft.sourcePath) return null
    const step = UPLOAD_STEPS.find((s) => s.index === state.currentStep)
    if (!step) return null
    const source = state.draft.sourcePath
    if (!source) return step.title
    const base = source.split(/[/\\]/).filter(Boolean).at(-1)
    return base ? `${step.title} · ${base}` : step.title
  }

  return (
    <footer class="app-no-drag border-t border-border bg-surface py-1 px-2.5 flex gap-3 text-sm text-fg-secondary items-center min-h-8">
      <button
        type="button"
        onClick={props.onOpenHealth}
        title={props.health.label}
        class="inline-flex items-center gap-1.5 bg-transparent border border-transparent rounded-sm py-0.5 px-1.5 text-fg-secondary text-sm transition-colors duration-120 ease-snappy hover:bg-hover hover:text-fg"
      >
        <span class={['flex', HEALTH_TONE_CLASS[props.health.tone]]}>
          <Icon name={props.health.icon} size={14} />
        </span>
        <span>{props.health.label}</span>
      </button>

      <span
        title="Successful source and transcode uploads"
        class="text-fg-secondary whitespace-nowrap"
      >
        Uploads: {new Intl.NumberFormat().format(props.uploadCount)}
      </span>

      <span
        class="flex-1 min-w-0 truncate text-fg-muted"
        title={stepLabel() ?? undefined}
      >
        {stepLabel() ?? ''}
      </span>

      <IconButton
        icon={isLightTheme(props.theme) ? 'sun' : 'moon'}
        label={isLightTheme(props.theme) ? 'Switch to dark theme' : 'Switch to light theme'}
        size="sm"
        onClick={props.onToggleTheme}
      />
    </footer>
  )
}
