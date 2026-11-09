import { For, Show, createEffect, createMemo, createSignal, onSettled, untrack } from 'solid-js'
import { renderBbcode } from '@shared/bbcode/render'
import {
  ALBUM_TEMPLATE_FIELDS,
  DESCRIPTION_SAMPLES,
  buildAlbumDescriptionContext,
  checkAlbumTemplate,
  type DescriptionSample,
  type SampleCheck,
  type TemplateProblem
} from '@shared/upload/albumDescription'
import { Button, Icon, ariaBool } from '../ui'
import { TemplateEditor, type TemplateEditorApi } from '../components/TemplateEditor'

const TRACK_LOOP =
  '{% for track in tracks %}\n[b]{{ number }}.[/b] {{ title }}{% if duration %} [i]({{ duration }})[/i]{% endif %}\n{% endfor %}\n'
/** Fields every release has. The rest go in with an `if` around them. */
const ALWAYS_SET = new Set(['artist', 'artist_bbcode', 'album', 'tracklist', 'number', 'title', 'disc'])
const DISC_HEADING = '{% if disc_start %}\n\n[b]Disc {{ disc }}[/b]\n{% endif %}\n'

type Status = 'ok' | 'warning' | 'error'

export function DescriptionTemplatePanel(props: {
  value: string
  onChange: (value: string) => void
}) {
  let editor: TemplateEditorApi | undefined
  let copiedTimer: number | undefined
  const [checked, setChecked] = createSignal(untrack(() => props.value))
  const [current, setCurrent] = createSignal<DescriptionSample | null>(null)
  const [selectedId, setSelectedId] = createSignal(DESCRIPTION_SAMPLES[0]!.id)
  const [copied, setCopied] = createSignal(false)

  onSettled(() => {
    let alive = true
    void window.gravlax.config
      .currentDescriptionSample()
      .then((sample) => {
        if (!alive || !sample) return
        setCurrent(sample)
        setSelectedId(sample.id)
      })
      .catch(() => {})
    return () => {
      alive = false
      if (copiedTimer !== undefined) window.clearTimeout(copiedTimer)
    }
  })

  // Typing stays smooth; every sample is checked once the user pauses.
  createEffect(
    () => props.value,
    (value) => {
      const timer = window.setTimeout(() => setChecked(value), 120)
      return () => window.clearTimeout(timer)
    }
  )

  const samples = createMemo(() => [...(current() ? [current()!] : []), ...DESCRIPTION_SAMPLES])
  const check = createMemo(() => checkAlbumTemplate(checked(), samples()))
  const selected = createMemo(
    () => check().samples.find((s) => s.id === selectedId()) ?? check().samples[0]!
  )
  const status = (sample: SampleCheck): Status => {
    if (sample.problems.some((p) => p.severity === 'error')) return 'error'
    return sample.problems.length > 0 ? 'warning' : 'ok'
  }
  const summary = createMemo((): { status: Status; text: string } => {
    const syntax = check().problems.length
    if (syntax > 0) return { status: 'error', text: `${syntax} template error${syntax === 1 ? '' : 's'}` }
    const total = check().samples.length
    const failing = check().samples.filter((s) => status(s) === 'error').length
    if (failing > 0) return { status: 'error', text: `Breaks on ${failing} of ${total} sample releases` }
    const warned = check().samples.filter((s) => status(s) === 'warning').length
    if (warned > 0) return { status: 'warning', text: `Warnings on ${warned} of ${total} sample releases` }
    return { status: 'ok', text: `Works on all ${total} sample releases` }
  })
  const problems = createMemo(() =>
    [...check().problems, ...selected().problems].sort(
      (a, b) => Number(a.severity === 'warning') - Number(b.severity === 'warning') || (a.start ?? -1) - (b.start ?? -1)
    )
  )
  const marks = createMemo(() =>
    problems().flatMap((p) => (p.start === undefined ? [] : [{ start: p.start, end: p.end ?? p.start + 1, severity: p.severity }]))
  )
  const context = createMemo(() => {
    const sample = samples().find((s) => s.id === selected().id)!
    return buildAlbumDescriptionContext(sample.tracks, sample.metadata)
  })
  const fieldValue = (name: string, track: boolean | undefined): string => {
    const ctx = context()
    const value = track ? (ctx.tracks as Array<Record<string, string>>)[0]?.[name] : ctx[name]
    if (Array.isArray(value)) return `${value.length} tracks`
    return String(value ?? '').split('\n')[0] ?? ''
  }

  const insertField = (name: string): void => {
    if (name === 'tracks') return editor?.insert(TRACK_LOOP)
    if (name === 'disc_start') return editor?.insert(DISC_HEADING)
    editor?.insert(ALWAYS_SET.has(name) ? `{{ ${name} }}` : `{% if ${name} %}{{ ${name} }}{% endif %}`)
  }

  const copy = async (): Promise<void> => {
    const text = selected().text
    if (!text) return
    await window.gravlax.clipboard.writeText(text)
    setCopied(true)
    if (copiedTimer !== undefined) window.clearTimeout(copiedTimer)
    copiedTimer = window.setTimeout(() => setCopied(false), 1500)
  }

  const statusIcon = (value: Status) => (value === 'ok' ? 'check' : value === 'error' ? 'x' : 'alert-triangle')

  return (
    <div class="tpl-panel">
      <div class="tpl-columns">
        <section class="tpl-card">
          <header class="tpl-card-head">
            <span class="tpl-card-title">Template</span>
            <span
              class={`tpl-summary tpl-status-${summary().status}`}
              title="Your template is rendered with each sample release to catch missing, empty or broken parts."
            >
              <Icon name={statusIcon(summary().status)} size={13} />
              {summary().text}
            </span>
          </header>
          <TemplateEditor
            label="Album description template"
            value={props.value}
            marks={marks()}
            onInput={props.onChange}
            ref={(api) => (editor = api)}
          />
          <Show when={problems().length > 0}>
            <div class="tpl-card-foot tpl-problems">
              <div class="tpl-foot-caption">On {selected().name}</div>
              <For each={problems()}>
                {(problem: TemplateProblem) => (
                  <button
                    type="button"
                    class={`tpl-problem tpl-status-${problem.severity}`}
                    disabled={problem.start === undefined}
                    onClick={() => problem.start !== undefined && editor?.select(problem.start, problem.end ?? problem.start)}
                  >
                    <Icon name={statusIcon(problem.severity)} size={13} />
                    <span class="tpl-problem-text">{problem.message}</span>
                  </button>
                )}
              </For>
            </div>
          </Show>
        </section>

        <section class="tpl-card">
          <header class="tpl-card-head">
            <span class="tpl-card-title">Preview</span>
            <div class="tpl-card-actions">
              <Button variant="secondary" disabled={!selected().text} onClick={() => void copy()}>
                {copied() ? 'Copied' : 'Copy BBCode'}
              </Button>
            </div>
          </header>
          <div class="tpl-samples" role="tablist" aria-label="Sample release">
            <span class="tpl-samples-label">Sample:</span>
            <For each={check().samples}>
              {(sample) => (
                <button
                  type="button"
                  role="tab"
                  class="tpl-sample"
                  aria-selected={ariaBool(sample.id === selected().id)}
                  onClick={() => setSelectedId(sample.id)}
                  title={`Preview the template with ${sample.name.toLowerCase()} data`}
                >
                  {sample.name}
                  <Show when={status(sample) !== 'ok'}>
                    <span class={`tpl-dot tpl-status-${status(sample)}`} aria-label={`has ${status(sample)}s`} />
                  </Show>
                </button>
              )}
            </For>
          </div>

          <div class="tpl-preview-body">
            <div class="mono upload-report-bbcode-preview tpl-preview" innerHTML={renderBbcode(selected().text)} />
          </div>
        </section>
      </div>

      <section class="tpl-card">
        <header class="tpl-card-head">
          <span class="tpl-card-title">Fields</span>
          <span class="tpl-card-hint">
            Click a field to insert it at the cursor. Wrap optional parts in {'{% if field %} … {% endif %}'}. A line holding only a {'{% %}'} tag is left out of the output.
          </span>
        </header>
        <div class="tpl-fields" role="list">
          <div class="tpl-field tpl-field-head" aria-hidden="true">
            <span>Field</span>
            <span>Meaning</span>
            <span>On {selected().name}</span>
          </div>
          <For each={ALBUM_TEMPLATE_FIELDS}>
            {(field) => (
              <button type="button" role="listitem" class="tpl-field" onClick={() => insertField(field.name)}>
                <span class="mono tpl-field-name">{field.name}</span>
                <span>{field.description}</span>
                <span class="mono tpl-field-value">{fieldValue(field.name, field.track) || '—'}</span>
              </button>
            )}
          </For>
        </div>
      </section>
    </div>
  )
}
