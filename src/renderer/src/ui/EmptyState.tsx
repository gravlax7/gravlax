import type { JSX } from '@solidjs/web'
import { Show } from 'solid-js'
import { Icon, type IconName } from './Icon'

export function EmptyState(props: {
  icon?: IconName
  title: string
  description?: string
  action?: JSX.Element
  class?: string
}) {
  return (
    <div
      class={[
        'flex flex-col items-center justify-center gap-3 py-12 px-4 text-center text-fg-secondary',
        props.class
      ]}
    >
      <Show when={props.icon}>
        {(icon) => (
          <div class="flex items-center justify-center size-12 rounded-lg bg-hover text-fg-muted">
            <Icon name={icon()} size={22} />
          </div>
        )}
      </Show>
      <h3 class="m-0 text-lg font-semibold text-fg">{props.title}</h3>
      <Show when={props.description}>
        {(desc) => <p class="m-0 max-w-[360px] text-md text-fg-secondary">{desc()}</p>}
      </Show>
      <Show when={props.action}>{(action) => action()}</Show>
    </div>
  )
}
