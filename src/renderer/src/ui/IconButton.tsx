import type { JSX } from '@solidjs/web'
import { omit } from 'solid-js'
import { Icon, type IconName } from './Icon'

export function IconButton(
  props: {
    icon: IconName
    label: string
    size?: 'sm' | 'md'
    tone?: 'default' | 'danger'
    variant?: 'ghost' | 'surface'
    active?: boolean
  } & Omit<JSX.ButtonHTMLAttributes<HTMLButtonElement>, 'children'>
) {
  const rest = omit(props, 'icon', 'label', 'size', 'tone', 'variant', 'active', 'class')
  const size = () => props.size ?? 'md'
  const tone = () => props.tone ?? 'default'
  const variant = () => props.variant ?? 'ghost'

  const styleClasses = () => {
    if (props.active) {
      return 'bg-accent-dim border-accent-border text-accent enabled:hover:bg-accent-dim'
    }
    if (variant() === 'surface') {
      return 'bg-surface/85 border-border text-fg shadow-sm focus-visible:ring-focus enabled:hover:bg-hover enabled:hover:border-border-strong'
    }
    if (tone() === 'danger') {
      return 'bg-transparent border-transparent text-fg-secondary enabled:hover:bg-error/12 enabled:hover:text-error'
    }
    return 'bg-transparent border-transparent text-fg-secondary enabled:hover:bg-hover enabled:hover:text-fg'
  }

  return (
    <button
      {...rest}
      type={rest.type ?? 'button'}
      aria-label={props.label}
      title={rest.title ?? props.label}
      class={[
        'inline-flex items-center justify-center p-0 border rounded-sm transition-colors duration-120 ease-snappy disabled:opacity-45 disabled:cursor-default app-no-drag',
        size() === 'sm' ? 'size-7' : 'size-8',
        styleClasses(),
        props.class
      ]}
    >
      <Icon name={props.icon} size={size() === 'sm' ? 14 : 16} />
    </button>
  )
}
