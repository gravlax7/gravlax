import type { JSX } from '@solidjs/web'
import { omit } from 'solid-js'

export type ControlSurface = 'base' | 'surface'
export type InputDensity = 'default' | 'compact' | 'inline'

const CONTROL_BASE =
  'min-w-0 text-fg placeholder:text-fg-muted transition-colors duration-120 ease-snappy focus:outline-none disabled:opacity-45 disabled:cursor-not-allowed'

const INPUT_DENSITY: Record<InputDensity, string> = {
  default: 'h-8 px-2.5',
  compact: 'h-auto py-1 px-2',
  inline: 'h-auto py-0 px-1'
}

export function Input(
  props: {
    surface?: ControlSurface
    invalid?: boolean
    mono?: boolean
    density?: InputDensity
    bare?: boolean
    fullWidth?: boolean
  } & JSX.InputHTMLAttributes<HTMLInputElement>
) {
  const rest = omit(props, 'surface', 'invalid', 'mono', 'density', 'bare', 'fullWidth', 'class')
  const surface = () => ((props.surface ?? 'base') === 'surface' ? 'bg-surface' : 'bg-base')
  const density = () => props.density ?? 'default'

  return (
    <input
      {...rest}
      class={[
        CONTROL_BASE,
        props.fullWidth !== false && 'w-full',
        surface(),
        INPUT_DENSITY[density()],
        props.bare
          ? 'border-0 rounded-none'
          : [
              'rounded-sm border focus:border-border-focus',
              props.invalid ? 'border-error/65' : 'border-border'
            ],
        props.mono && 'font-mono',
        props.class
      ]}
    />
  )
}

export function Textarea(
  props: {
    surface?: ControlSurface
    invalid?: boolean
    mono?: boolean
    density?: Exclude<InputDensity, 'compact'>
  } & JSX.TextareaHTMLAttributes<HTMLTextAreaElement>
) {
  const rest = omit(props, 'surface', 'invalid', 'mono', 'density', 'class')
  const surface = () => ((props.surface ?? 'base') === 'surface' ? 'bg-surface' : 'bg-base')

  return (
    <textarea
      {...rest}
      class={[
        CONTROL_BASE,
        'w-full rounded-sm border focus:border-border-focus',
        surface(),
        (props.density ?? 'default') === 'inline' ? 'py-0.5 px-1' : 'py-1.5 px-2.5',
        props.invalid ? 'border-error/65' : 'border-border',
        props.mono && 'font-mono',
        props.class
      ]}
    />
  )
}
