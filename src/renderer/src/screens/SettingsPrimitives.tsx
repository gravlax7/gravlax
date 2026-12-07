import { Show, createEffect, createSignal } from 'solid-js'
import type { JSX } from '@solidjs/web'
import type { ConnectionTestResult } from '@shared/ipc'
import type { ValidationIssue } from '@shared/types/config'
import { blurOnEnter } from '../keybinds'
import {
  Button,
  Field as UiField,
  FieldError as UiFieldError,
  FieldLabel,
  Icon,
  IconButton,
  Input,
  Toggle
} from '../ui'

export function Field(props: {
  label: string
  for?: string
  labelExtra?: JSX.Element
  issue?: ValidationIssue
  hint?: JSX.Element
  compact?: boolean
  indent?: boolean
  children: JSX.Element
}) {
  return (
    <UiField
      label={props.label}
      for={props.for}
      labelExtra={props.labelExtra}
      error={props.issue?.message}
      hint={props.hint}
      emphasis="strong"
      compact={props.compact}
      indent={props.indent}
    >
      {props.children}
    </UiField>
  )
}

export function ToggleField(props: {
  on: boolean
  label: string
  icon?: JSX.Element
  heading?: boolean
  description?: string
  onChange: (on: boolean) => void
}) {
  return (
    <div class="inline-flex items-start gap-2.5 self-start">
      <div class={['flex items-center shrink-0', props.heading ? 'h-5' : 'h-[19px]']}>
        <Toggle on={props.on} label={props.label} onChange={props.onChange} />
      </div>
      <div class="flex flex-col gap-[3px] cursor-pointer" onClick={() => props.onChange(!props.on)}>
        <Show
          when={props.heading}
          fallback={
            <FieldLabel emphasis="strong" class="inline-flex items-center gap-2">
              {props.icon}
              <span>{props.label}</span>
            </FieldLabel>
          }
        >
          <span class="text-lg font-bold text-fg leading-[1.25] inline-flex items-center gap-2">
            {props.icon}
            <span>{props.label}</span>
          </span>
        </Show>
        <Show when={props.description}>
          {(desc) => <div class="text-sm leading-[1.4] text-fg-muted">{desc()}</div>}
        </Show>
      </div>
    </div>
  )
}

export function FieldError(props: { issue?: ValidationIssue }) {
  return <UiFieldError message={props.issue?.message} />
}

export function SensitiveInput(props: {
  id?: string
  label: string
  value: string
  invalid?: boolean
  revealed: boolean
  onReveal: () => void
  onInput: (value: string) => void
}) {
  return (
    <div class="relative flex items-center min-w-0">
      <Input
        id={props.id}
        surface="surface"
        mono
        invalid={props.invalid}
        class="pr-9"
        type={props.revealed ? 'text' : 'password'}
        aria-label={props.label}
        value={props.value}
        onInput={(e) => props.onInput(e.currentTarget.value)}
        onKeyDown={blurOnEnter}
      />
      <IconButton
        size="sm"
        class="absolute right-[3px] top-1/2 -translate-y-1/2"
        icon={props.revealed ? 'eye-off' : 'eye'}
        label={props.revealed ? `Hide ${props.label}` : `Reveal ${props.label}`}
        onClick={props.onReveal}
      />
    </div>
  )
}

export function ConnectionTestAction(props: {
  connectionKey: () => string
  disabled?: boolean
  onTest: () => Promise<ConnectionTestResult>
  onStateChange?: (active: boolean) => void
}) {
  const [testing, setTesting] = createSignal(false)
  const [result, setResult] = createSignal<ConnectionTestResult>()
  let runId = 0

  createEffect(
    () => props.connectionKey(),
    () => {
      runId++
      setTesting(false)
      setResult(undefined)
      props.onStateChange?.(false)
    }
  )

  const run = async (): Promise<void> => {
    const currentRun = ++runId
    setTesting(true)
    setResult(undefined)
    props.onStateChange?.(true)
    try {
      const outcome = await props.onTest()
      if (currentRun !== runId) return
      setResult(outcome)
    } catch (err) {
      if (currentRun !== runId) return
      setResult({
        ok: false,
        error: err instanceof Error ? err.message : String(err)
      })
    } finally {
      if (currentRun === runId) setTesting(false)
    }
  }

  return (
    <div class="flex items-center justify-end gap-3 min-w-0 flex-1">
      <Show when={result()}>
        {(res) => (
          <span
            class={[
              'inline-flex items-center gap-[5px] text-sm leading-[1.35] min-w-0 text-right',
              res().ok ? 'text-success' : 'text-error'
            ]}
            role="status"
          >
            <Icon name={res().ok ? 'check' : 'x'} size={14} />
            <span>{formatOutcome(res())}</span>
          </span>
        )}
      </Show>
      <Button
        variant="secondary"
        size="sm"
        class="shrink-0"
        loading={testing()}
        disabled={props.disabled}
        onClick={() => void run()}
      >
        <Show when={!testing()}>
          <Icon name="plug" size={14} />
        </Show>
        Test connection
      </Button>
    </div>
  )
}

function formatOutcome(res: ConnectionTestResult): string {
  return res.ok ? res.detail : res.error
}

export function imageHostDisplayName(id: string): string {
  switch (id) {
    case 'thesungod':
      return 'Ra (thesungod)'
    case 'imgbb':
      return 'imgbb'
    case 'catbox':
      return 'Catbox'
    case 'ptscreens':
      return 'PTScreens'
    case 'redacted':
      return 'Redacted'
    case '':
      return 'None'
    default:
      return id
  }
}
