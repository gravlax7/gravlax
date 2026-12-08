import type { JSX } from '@solidjs/web'

export type BadgeTone = 'neutral' | 'accent' | 'success' | 'warning' | 'error' | 'info'

const BADGE_TONES: Record<BadgeTone, string> = {
  neutral: 'bg-hover text-fg-secondary',
  accent: 'bg-accent-dim text-accent',
  success: 'bg-success/18 text-success',
  warning: 'bg-warning/18 text-warning',
  error: 'bg-error/18 text-error',
  info: 'bg-info/18 text-info'
}

const DOT_TONES: Record<BadgeTone, string> = {
  neutral: 'bg-fg-muted',
  accent: 'bg-accent',
  success: 'bg-success',
  warning: 'bg-warning',
  error: 'bg-error',
  info: 'bg-info'
}

export function Badge(props: {
  tone?: BadgeTone
  children?: JSX.Element
  class?: string
}) {
  const tone = () => props.tone ?? 'neutral'
  return (
    <span
      class={[
        'inline-flex items-center gap-1 h-5 px-2 rounded-full text-xs font-medium leading-none whitespace-nowrap',
        BADGE_TONES[tone()],
        props.class
      ]}
    >
      {props.children}
    </span>
  )
}

export function StatusDot(props: { tone?: BadgeTone; title?: string; class?: string }) {
  const tone = () => props.tone ?? 'accent'
  return (
    <span
      class={['inline-block size-2 rounded-full shrink-0', DOT_TONES[tone()], props.class]}
      title={props.title}
    />
  )
}
