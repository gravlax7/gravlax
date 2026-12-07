import { For, Show } from 'solid-js'
import type { BackgroundTask } from '@shared/types'
import { Icon, ProgressBar, Spinner } from '../ui'

export function TaskWidget(props: {
  tasks: BackgroundTask[]
  onJump: (step: string) => void
  compact?: boolean
}) {
  return (
    <Show when={props.tasks.length > 0}>
      <div
        class={[
          'app-no-drag bg-surface flex flex-col shrink-0',
          props.compact
            ? 'border-t border-border py-1.5 px-0 gap-0 max-h-[45%] overflow-y-auto'
            : 'border-b border-border py-2 px-3 gap-1.5 overflow-y-visible'
        ]}
      >
        <For each={props.tasks}>
          {(task) => (
            <button
              type="button"
              onClick={() => props.onJump(task.step)}
              class={[
                'flex items-center w-full text-left transition-colors duration-120 ease-snappy',
                props.compact
                  ? 'gap-2 py-1.5 px-3 bg-transparent border-0 rounded-none hover:bg-hover'
                  : 'gap-2.5 py-1.5 px-2 bg-raised border border-border rounded-sm hover:border-border-strong'
              ]}
            >
              <Show
                when={task.status === 'running'}
                fallback={
                  <Icon
                    name="clock"
                    size={12}
                    title="Waiting"
                    class="text-fg-muted"
                  />
                }
              >
                <Spinner size="sm" />
              </Show>
              <div class="flex-1 min-w-0">
                <div
                  class={[
                    'font-semibold truncate',
                    props.compact ? 'text-xs' : 'text-sm',
                    task.progressTotal > 0 ? 'mb-1' : 'mb-0'
                  ]}
                >
                  {task.title || task.id}
                </div>
                <Show when={task.progressTotal > 0}>
                  <ProgressBar
                    value={task.progressCurrent}
                    max={task.progressTotal}
                    label={task.progressLabel || task.title}
                  />
                </Show>
              </div>
            </button>
          )}
        </For>
      </div>
    </Show>
  )
}
