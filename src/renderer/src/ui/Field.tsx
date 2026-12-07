import { Show } from 'solid-js'
import type { JSX } from '@solidjs/web'

export function FieldLabel(props: {
  for?: string
  emphasis?: 'default' | 'strong'
  class?: string
  children: JSX.Element
}) {
  const textClass = () =>
    (props.emphasis ?? 'default') === 'strong'
      ? 'text-md font-medium text-fg'
      : 'text-sm text-fg-secondary'

  return (
    <Show
      when={props.for}
      fallback={<span class={[textClass(), props.class]}>{props.children}</span>}
    >
      {(id) => (
        <label class={[textClass(), props.class]} for={id()}>
          {props.children}
        </label>
      )}
    </Show>
  )
}

export function FieldError(props: { message?: string }) {
  return (
    <Show when={props.message}>
      {(message) => <div class="text-sm text-error">{message()}</div>}
    </Show>
  )
}

export function Field(props: {
  label: string
  for?: string
  labelExtra?: JSX.Element
  headerRight?: JSX.Element
  error?: string
  hint?: JSX.Element
  emphasis?: 'default' | 'strong'
  compact?: boolean
  indent?: boolean
  class?: string
  children: JSX.Element
}) {
  return (
    <div
      class={[
        'flex flex-col gap-1.5 min-w-0',
        props.compact && 'max-w-none @lg:max-w-80',
        props.indent && 'pl-[54px]',
        props.class
      ]}
    >
      <Show
        when={props.labelExtra || props.headerRight}
        fallback={
          <FieldLabel for={props.for} emphasis={props.emphasis}>
            {props.label}
          </FieldLabel>
        }
      >
        <div class="flex items-center justify-between gap-3">
          <div class="inline-flex items-center gap-2 min-w-0">
            <FieldLabel for={props.for} emphasis={props.emphasis}>
              {props.label}
            </FieldLabel>
            {props.labelExtra}
          </div>
          {props.headerRight}
        </div>
      </Show>
      {props.children}
      <FieldError message={props.error} />
      <Show when={props.hint}>
        {(hint) => <div class="text-sm leading-[1.4] text-fg-muted">{hint()}</div>}
      </Show>
    </div>
  )
}
