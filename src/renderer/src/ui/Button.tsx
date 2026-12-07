import type { JSX } from '@solidjs/web'
import { Show, omit } from 'solid-js'
import { Spinner } from './Spinner'

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'warning' | 'link'
export type ButtonSize = 'sm' | 'md'

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary:
    'bg-accent text-accent-fg border-accent enabled:hover:bg-accent-hover enabled:hover:border-accent-hover',
  secondary:
    'bg-hover text-fg border-border enabled:hover:bg-border-strong enabled:hover:border-border-strong',
  ghost:
    'bg-transparent text-fg-secondary border-transparent enabled:hover:bg-hover enabled:hover:text-fg',
  danger:
    'bg-transparent text-error border-border enabled:hover:bg-error/14 enabled:hover:border-error',
  warning:
    'bg-transparent text-fg border-warning/30 enabled:hover:bg-warning/12 enabled:hover:border-warning',
  link: 'inline-flex items-center gap-2 p-0 border-0 bg-transparent text-accent text-sm text-left wrap-anywhere enabled:hover:underline disabled:opacity-45 disabled:cursor-default app-no-drag'
}

export function Button(
  props: {
    variant?: ButtonVariant
    size?: ButtonSize
    loading?: boolean
    wrap?: boolean
    flush?: boolean
    children?: JSX.Element
  } & JSX.ButtonHTMLAttributes<HTMLButtonElement>
) {
  const rest = omit(props, 'variant', 'size', 'loading', 'wrap', 'flush', 'children', 'class', 'disabled')
  const variant = () => props.variant ?? 'secondary'
  const size = () => props.size ?? 'md'

  const sizeClass = () => {
    if (variant() === 'link') return ''
    const px = props.flush ? 'px-0' : size() === 'sm' ? 'px-2.5' : 'px-3.5'
    if (props.wrap) {
      return size() === 'sm' ? `min-h-7 ${px} py-[5px] text-sm` : `min-h-8 ${px} py-[5px] text-md`
    }
    return size() === 'sm' ? `h-7 ${px} text-sm` : `h-8 ${px} text-md`
  }

  return (
    <button
      {...rest}
      type={rest.type ?? 'button'}
      disabled={props.disabled || props.loading}
      class={[
        variant() === 'link'
          ? VARIANT_CLASSES.link
          : [
              'inline-flex items-center justify-center gap-2 border rounded-sm font-medium leading-[1.2] transition-colors duration-120 ease-snappy disabled:opacity-45 disabled:cursor-default app-no-drag',
              props.wrap ? 'text-left' : 'whitespace-nowrap',
              sizeClass(),
              VARIANT_CLASSES[variant()]
            ],
        props.class
      ]}
    >
      <Show when={props.loading}>
        <Spinner size="sm" />
      </Show>
      {props.children}
    </button>
  )
}
