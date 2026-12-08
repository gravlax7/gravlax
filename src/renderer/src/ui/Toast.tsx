import { For } from 'solid-js'
import type { NotifyPayload } from '@shared/types'
import { Icon, type IconName } from './Icon'
import { IconButton } from './IconButton'

export type ToastItem = NotifyPayload & { id: number }

const LEVEL_BORDER: Record<NotifyPayload['level'], string> = {
  info: 'border-info/50',
  success: 'border-success/50',
  warning: 'border-warning/50',
  error: 'border-error/50'
}

const LEVEL_TEXT: Record<NotifyPayload['level'], string> = {
  info: 'text-info',
  success: 'text-success',
  warning: 'text-warning',
  error: 'text-error'
}

function levelIcon(level: NotifyPayload['level']): IconName {
  switch (level) {
    case 'success':
      return 'check'
    case 'warning':
      return 'alert-triangle'
    case 'error':
      return 'x'
    default:
      return 'info'
  }
}

export function ToastStack(props: {
  items: ToastItem[]
  onDismiss: (id: number) => void
}) {
  return (
    <div
      class="fixed top-[calc(var(--titlebar-height)+12px)] right-4 z-toast flex flex-col gap-2 max-w-[380px] pointer-events-none"
      aria-live="polite"
      aria-relevant="additions"
    >
      <For each={props.items}>
        {(item) => (
          <div
            class={[
              'flex items-center gap-2 py-2 pr-2 pl-3 bg-raised border rounded-md shadow-md pointer-events-auto app-no-drag',
              LEVEL_BORDER[item.level]
            ]}
            role="status"
          >
            <span
              class={[
                'inline-flex items-center justify-center size-4 shrink-0 leading-none',
                LEVEL_TEXT[item.level]
              ]}
            >
              <Icon name={levelIcon(item.level)} size={16} />
            </span>
            <div class="flex-1 min-w-0 text-md leading-[1.35] py-0.5">{item.message}</div>
            <IconButton
              icon="x"
              label="Dismiss"
              size="sm"
              class="shrink-0 m-0"
              onClick={() => props.onDismiss(item.id)}
            />
          </div>
        )}
      </For>
    </div>
  )
}
