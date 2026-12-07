import { For, Show } from 'solid-js'
import type { UploadFlowStateJSON } from '@shared/types'
import {
  UPLOAD_STEPS,
  canNavigateToStep,
  stepNodeStatus,
  transcodeStepHidden
} from '@shared/upload/stepGating'
import { Icon } from '../../ui'

const NODE_TEXT_CLASSES = {
  current: 'text-accent font-semibold',
  done: 'text-fg-muted',
  error: 'text-error',
  upcoming: 'text-fg-secondary'
} as const

const NUM_CLASSES = {
  current: 'bg-accent border-accent text-accent-fg',
  done: 'bg-hover border-border text-success',
  error: 'border-error text-error',
  upcoming: 'border-border'
} as const

export function Stepper(props: {
  state: UploadFlowStateJSON
  skipTranscode: boolean
  onNavigate: (index: number) => void
}) {
  const steps = () =>
    UPLOAD_STEPS.filter(
      (step) => step.id !== 'transcode' || !transcodeStepHidden(props.state, props.skipTranscode)
    )

  return (
    <nav class="flex items-center gap-0 flex-wrap" role="navigation" aria-label="Upload steps">
      <For each={steps()}>
        {(step, i) => {
          const status = () => stepNodeStatus(step.index, props.state)
          const canNav = () => canNavigateToStep(step.index, props.state)
          const isCurrent = () => step.index === props.state.currentStep
          return (
            <div class="flex items-center flex-none">
              <button
                type="button"
                class={[
                  'flex items-center gap-2 py-1 px-2 border border-transparent rounded-sm bg-transparent text-sm app-no-drag transition-colors duration-120 ease-snappy enabled:hover:bg-hover enabled:hover:text-fg disabled:opacity-45 disabled:cursor-default',
                  NODE_TEXT_CLASSES[status()]
                ]}
                aria-current={isCurrent() ? 'step' : undefined}
                disabled={!canNav()}
                onClick={() => props.onNavigate(step.index)}
              >
                <span
                  class={[
                    'flex items-center justify-center size-[22px] rounded-full border text-sm font-medium shrink-0',
                    NUM_CLASSES[status()]
                  ]}
                >
                  <Show when={status() === 'done'}>
                    <Icon name="check" size={14} />
                  </Show>
                  <Show when={status() === 'error'}>
                    <Icon name="alert-triangle" size={14} />
                  </Show>
                  <Show when={status() !== 'done' && status() !== 'error'}>{i() + 1}</Show>
                </span>
                <span class="whitespace-nowrap">{step.title}</span>
              </button>
              <Show when={i() < steps().length - 1}>
                <div
                  class={[
                    'w-5 h-px mx-1',
                    step.index < props.state.currentStep ? 'bg-accent-border' : 'bg-border'
                  ]}
                />
              </Show>
            </div>
          )
        }}
      </For>
    </nav>
  )
}
