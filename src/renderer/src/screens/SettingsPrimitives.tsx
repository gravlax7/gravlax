import { Show, createEffect, createSignal } from 'solid-js'
import type { JSX } from '@solidjs/web'
import type { ConnectionTestResult } from '@shared/ipc'
import type { ValidationIssue } from '@shared/types/config'
import { Toggle } from '../components/Toggle'
import { blurOnEnter } from '../keybinds'
import { Button, Icon, IconButton } from '../ui'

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
    <div class={['tc-field', { 'tc-field-compact': props.compact, 'tc-indent': props.indent }]}>
      <Show
        when={props.labelExtra}
        fallback={
          <Show
            when={props.for}
            fallback={<span class="settings-field-label">{props.label}</span>}
          >
            {(id) => (
              <label class="settings-field-label" for={id()}>
                {props.label}
              </label>
            )}
          </Show>
        }
      >
        {(extra) => (
          <div style={{ display: 'flex', 'align-items': 'center', gap: '6px' }}>
            <label class="settings-field-label" for={props.for}>
              {props.label}
            </label>
            {extra()}
          </div>
        )}
      </Show>
      {props.children}
      <FieldError issue={props.issue} />
      <Show when={props.hint}>{(hint) => <div class="tc-field-hint">{hint()}</div>}</Show>
    </div>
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
    <div class="tc-toggle-field">
      <div class="tc-toggle-control" data-heading={props.heading ? 'true' : undefined}>
        <Toggle on={props.on} label={props.label} onChange={props.onChange} />
      </div>
      <div class="tc-toggle-copy" onClick={() => props.onChange(!props.on)}>
        <span class={props.heading ? 'tc-section-title tc-title-inline' : 'settings-field-label'}>
          {props.icon}
          <span>{props.label}</span>
        </span>
        <Show when={props.description}>
          {(desc) => <div class="tc-field-hint">{desc()}</div>}
        </Show>
      </div>
    </div>
  )
}

export function FieldError(props: { issue?: ValidationIssue }) {
  return (
    <Show when={props.issue}>
      {(issue) => <div class="tc-field-error">{issue().message}</div>}
    </Show>
  )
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
    <div class="tc-password-box">
      <input
        id={props.id}
        class={['mono', { 'tc-input-invalid': props.invalid }]}
        type={props.revealed ? 'text' : 'password'}
        aria-label={props.label}
        value={props.value}
        onInput={(e) => props.onInput(e.currentTarget.value)}
        onKeyDown={blurOnEnter}
      />
      <IconButton
        size="sm"
        class="tc-password-toggle"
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
    <div class="tc-test-group">
      <Show when={result()}>
        {(res) => (
          <span
            class={res().ok ? 'tc-test-status tc-test-ok' : 'tc-test-status tc-test-err'}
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
