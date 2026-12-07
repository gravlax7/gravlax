import { For } from 'solid-js'
import type { JSX } from '@solidjs/web'
import { formatKeybind } from '../keybinds'
import { ariaBool } from './aria'

export function Kbd(props: { keys: string[]; platform: NodeJS.Platform; class?: string }) {
  return (
    <span
      class={[
        'inline-flex items-center justify-center min-w-[18px] h-[18px] px-[5px] border border-border rounded-[3px] bg-raised text-fg font-mono text-[10px] leading-none',
        props.class
      ]}
    >
      {formatKeybind(props.keys, props.platform)}
    </span>
  )
}

export function SegmentedControl<T extends string>(props: {
  value: T
  options: Array<{ value: T; label: string }>
  onChange: (value: T) => void
  class?: string
  disabled?: boolean
}) {
  return (
    <div
      class={[
        'inline-flex flex-wrap gap-1 p-[3px] bg-surface border border-border rounded-md',
        props.class
      ]}
      role="radiogroup"
    >
      <For each={props.options} keyed={(option) => option.value}>
        {(option) => (
          <button
            type="button"
            role="radio"
            class="h-7 px-2.5 border border-transparent rounded-sm bg-transparent text-fg-secondary text-sm font-medium transition-colors duration-120 ease-snappy enabled:hover:bg-hover enabled:hover:text-fg aria-checked:bg-accent aria-checked:text-accent-fg aria-checked:border-accent aria-checked:enabled:hover:bg-accent-hover aria-checked:enabled:hover:border-accent-hover aria-checked:enabled:hover:text-accent-fg disabled:opacity-45 disabled:cursor-default"
            aria-checked={ariaBool(props.value === option().value)}
            disabled={props.disabled}
            onClick={() => props.onChange(option().value)}
          >
            {option().label}
          </button>
        )}
      </For>
    </div>
  )
}

export function Divider(props: { class?: string }) {
  return <hr class={['h-px bg-border border-0 m-0', props.class]} />
}

export function Skeleton(props: { class?: string }) {
  return <div class={['bg-skeleton animate-shimmer rounded-sm', props.class]} />
}

const CALLOUT_TONES = {
  info: 'border-[color-mix(in_srgb,var(--info)_40%,var(--border))] bg-[color-mix(in_srgb,var(--info)_8%,var(--bg-raised))]',
  warning:
    'border-[color-mix(in_srgb,var(--warning)_40%,var(--border))] bg-[color-mix(in_srgb,var(--warning)_8%,var(--bg-raised))]',
  error:
    'border-[color-mix(in_srgb,var(--error)_40%,var(--border))] bg-[color-mix(in_srgb,var(--error)_8%,var(--bg-raised))]'
} as const

export function Callout(props: {
  tone?: 'info' | 'warning' | 'error'
  children: JSX.Element
  class?: string
}) {
  const tone = () => props.tone ?? 'info'
  return (
    <div
      class={[
        'flex items-center gap-3 py-3 px-4 border rounded-md leading-[1.4]',
        CALLOUT_TONES[tone()],
        props.class
      ]}
    >
      {props.children}
    </div>
  )
}

export function HelpTip(props: { text: string }) {
  return (
    <span
      class="group relative inline-flex items-center justify-center size-4 border border-border-strong rounded-full text-fg-muted text-[10px] font-semibold leading-none cursor-help hover:text-fg hover:border-fg-muted focus-visible:text-fg focus-visible:border-fg-muted focus-visible:outline-none"
      tabindex="0"
      aria-label={props.text}
    >
      ?
      <span
        class="absolute top-[calc(100%+6px)] -left-2 z-tooltip w-80 py-2 px-2.5 border border-border-strong rounded-sm bg-raised shadow-md text-fg-secondary text-sm font-normal leading-[1.45] cursor-auto opacity-0 invisible transition-opacity duration-120 ease-snappy group-hover:opacity-100 group-hover:visible group-focus-visible:opacity-100 group-focus-visible:visible"
        role="tooltip"
      >
        {props.text}
      </span>
    </span>
  )
}
