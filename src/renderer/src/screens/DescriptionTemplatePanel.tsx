import { For, Show, createEffect, createMemo, createSignal, onSettled, untrack } from 'solid-js'
import type { DescriptionsConfig, ValidationIssue } from '@shared/types/config'
import { renderBbcode } from '@shared/bbcode/render'
import {
  DEFAULT_ALBUM_TEMPLATE,
  DESCRIPTION_SAMPLES,
  buildAlbumDescriptionContext,
  checkAlbumTemplate
} from '@shared/upload/albumDescription'
import {
  DEFAULT_RELEASE_TEMPLATE,
  DEFAULT_TRANSCODE_TEMPLATE,
  RELEASE_DESCRIPTION_SAMPLES,
  TRANSCODE_DESCRIPTION_SAMPLES,
  buildReleaseDescriptionContext,
  buildTranscodeDescriptionContext,
  checkReleaseTemplate,
  checkTranscodeTemplate,
  type CurrentDescriptionSamples,
  type DescriptionTemplateKind
} from '@shared/upload/releaseDescription'
import type { SampleCheck, TemplateCheck, TemplateProblem } from '@shared/upload/templateCheck'
import { Button, Icon, Toggle, ariaBool } from '../ui'
import { TemplateEditor, type TemplateEditorApi } from '../components/TemplateEditor'
import { DescriptionTemplateHelp } from './DescriptionTemplateHelp'

type Status = 'ok' | 'warning' | 'error'

const TEMPLATE_KINDS: Array<{
  id: DescriptionTemplateKind
  label: string
  editorLabel: string
  hint: string
  field: 'albumTemplate' | 'releaseTemplate' | 'transcodeTemplate'
  defaultValue: string
}> = [
  {
    id: 'album',
    label: 'Album',
    editorLabel: 'Album description template',
    hint: 'Shared by every format in the release group.',
    field: 'albumTemplate',
    defaultValue: DEFAULT_ALBUM_TEMPLATE
  },
  {
    id: 'release',
    label: 'Source release',
    editorLabel: 'Source release description template',
    hint: 'Used for the original FLAC torrent.',
    field: 'releaseTemplate',
    defaultValue: DEFAULT_RELEASE_TEMPLATE
  },
  {
    id: 'transcode',
    label: 'Transcode',
    editorLabel: 'Transcode description template',
    hint: 'Used for MP3 transcodes and 16-bit FLAC downconverts.',
    field: 'transcodeTemplate',
    defaultValue: DEFAULT_TRANSCODE_TEMPLATE
  }
]

function sampleStatus(sample: SampleCheck): Status {
  if (sample.problems.some((p) => p.severity === 'error')) return 'error'
  return sample.problems.length > 0 ? 'warning' : 'ok'
}

function checkStatus(check: TemplateCheck): Status {
  if (check.problems.length > 0 || check.samples.some((s) => sampleStatus(s) === 'error')) return 'error'
  return check.samples.some((s) => sampleStatus(s) === 'warning') ? 'warning' : 'ok'
}

export function DescriptionTemplatePanel(props: {
  value: DescriptionsConfig
  issues?: ValidationIssue[]
  saveAttempt?: number
  onChange: (value: DescriptionsConfig) => void
}) {
  let editor: TemplateEditorApi | undefined
  let copiedTimer: number | undefined
  const [kind, setKind] = createSignal<DescriptionTemplateKind>('album')
  const [checked, setChecked] = createSignal(untrack(() => props.value))
  const [current, setCurrent] = createSignal<CurrentDescriptionSamples | null>(null)
  const [selectedByKind, setSelectedByKind] = createSignal<Record<DescriptionTemplateKind, string>>({
    album: DESCRIPTION_SAMPLES[0]!.id,
    release: RELEASE_DESCRIPTION_SAMPLES[0]!.id,
    transcode: TRANSCODE_DESCRIPTION_SAMPLES[0]!.id
  })
  const [copied, setCopied] = createSignal(false)

  onSettled(() => {
    let alive = true
    void window.gravlax.config
      .currentDescriptionSample()
      .then((samples) => {
        if (!alive || !samples) return
        setCurrent(samples)
        setSelectedByKind((prev) => ({
          ...prev,
          album: samples.album.id,
          release: samples.release.id
        }))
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

  const activeMeta = createMemo(() => TEMPLATE_KINDS.find((item) => item.id === kind())!)
  const activeValue = (): string => props.value[activeMeta().field]

  createEffect(
    () => props.saveAttempt,
    (attempt) => {
      if (!attempt) return
      const issues = untrack(() => props.issues)
      if (!issues?.length) return
      const currentField = untrack(() => activeMeta().field)
      if (issues.some((issue) => issue.field === currentField)) return
      const failing = TEMPLATE_KINDS.find((item) => issues.some((issue) => issue.field === item.field))
      if (failing) setKind(failing.id)
    }
  )

  createEffect(
    () => kind(),
    () => {
      if (copiedTimer !== undefined) {
        window.clearTimeout(copiedTimer)
        copiedTimer = undefined
      }
      setCopied(false)
    }
  )

  const albumSamples = createMemo(() => [...(current() ? [current()!.album] : []), ...DESCRIPTION_SAMPLES])
  const releaseSamples = createMemo(() => [...(current() ? [current()!.release] : []), ...RELEASE_DESCRIPTION_SAMPLES])

  const albumTemplate = createMemo(() => checked().albumTemplate)
  const releaseTemplate = createMemo(() => checked().releaseTemplate)
  const transcodeTemplate = createMemo(() => checked().transcodeTemplate)
  const includeFooter = createMemo(() => checked().includeFooter)

  const checks = {
    album: createMemo(() => checkAlbumTemplate(albumTemplate(), albumSamples())),
    release: createMemo(() =>
      checkReleaseTemplate(releaseTemplate(), releaseSamples(), { includeFooter: includeFooter() })
    ),
    transcode: createMemo(() =>
      checkTranscodeTemplate(transcodeTemplate(), TRANSCODE_DESCRIPTION_SAMPLES, {
        includeFooter: includeFooter()
      })
    )
  }

  const check = (): TemplateCheck => checks[kind()]()
  const selectedId = (): string => selectedByKind()[kind()]
  const setSelectedId = (id: string): void => {
    setSelectedByKind((prev) => ({ ...prev, [kind()]: id }))
  }
  const selected = createMemo(
    () => check().samples.find((s) => s.id === selectedId()) ?? check().samples[0]!
  )

  const summary = createMemo((): { status: Status; text: string } => {
    const active = check()
    const syntax = active.problems.length
    if (syntax > 0) return { status: 'error', text: `${syntax} template error${syntax === 1 ? '' : 's'}` }
    const total = active.samples.length
    const failing = active.samples.filter((s) => sampleStatus(s) === 'error').length
    if (failing > 0) return { status: 'error', text: `Breaks on ${failing} of ${total} samples` }
    const warned = active.samples.filter((s) => sampleStatus(s) === 'warning').length
    if (warned > 0) return { status: 'warning', text: `Warnings on ${warned} of ${total} samples` }
    return { status: 'ok', text: `Works on all ${total} samples` }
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
    const sampleId = selected().id
    switch (kind()) {
      case 'album': {
        const list = albumSamples()
        const sample = list.find((s) => s.id === sampleId) ?? list[0]!
        return buildAlbumDescriptionContext(sample.tracks, sample.metadata)
      }
      case 'release': {
        const list = releaseSamples()
        const sample = list.find((s) => s.id === sampleId) ?? list[0]!
        return buildReleaseDescriptionContext(sample.input)
      }
      case 'transcode': {
        const sample =
          TRANSCODE_DESCRIPTION_SAMPLES.find((s) => s.id === sampleId) ?? TRANSCODE_DESCRIPTION_SAMPLES[0]!
        return buildTranscodeDescriptionContext(sample.input)
      }
    }
  })

  const updateActive = (nextValue: string): void => {
    props.onChange({ ...props.value, [activeMeta().field]: nextValue })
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
  const statusColor = (value: Status) => (value === 'ok' ? 'text-success' : value === 'error' ? 'text-error' : 'text-warning')

  return (
    <div class="flex flex-col gap-4">
      <div class="shrink-0 flex items-center flex-wrap gap-3">
        <div
          class="inline-flex items-center gap-0.5 p-[3px] border border-border rounded-md bg-surface"
          role="tablist"
          aria-label="Description type"
        >
          <For each={TEMPLATE_KINDS}>
            {(item) => {
              const dotStatus = () => checkStatus(checks[item.id]())
              return (
                <button
                  type="button"
                  role="tab"
                  class="inline-flex items-center gap-1.5 h-7 px-3 border border-transparent rounded-sm bg-transparent text-fg-secondary text-sm font-medium whitespace-nowrap hover:not-disabled:bg-hover hover:not-disabled:text-fg aria-selected:bg-raised aria-selected:border-border-strong aria-selected:text-fg aria-selected:shadow-sm aria-selected:hover:not-disabled:bg-raised"
                  aria-selected={ariaBool(kind() === item.id)}
                  onClick={() => setKind(item.id)}
                >
                  {item.label}
                  <Show when={dotStatus() !== 'ok'}>
                    <span
                      role="img"
                      class={['size-[7px] rounded-full bg-current', statusColor(dotStatus())]}
                      aria-label={`has ${dotStatus()}s`}
                    />
                  </Show>
                </button>
              )
            }}
          </For>
        </div>
        <span class="flex-1 min-w-[180px] text-fg-secondary text-sm">{activeMeta().hint}</span>
        <Show when={activeValue() !== activeMeta().defaultValue}>
          <Button variant="ghost" size="sm" onClick={() => updateActive(activeMeta().defaultValue)}>
            Reset template
          </Button>
        </Show>
      </div>

      <div class="grid grid-cols-1 min-[1101px]:grid-cols-2 min-[1101px]:grid-rows-1 gap-4 min-[1101px]:h-[max(380px,calc(100cqh-120px))]">
        <section class="flex flex-col min-w-0 min-h-[320px] min-[1101px]:min-h-0 border border-border rounded-md bg-raised overflow-hidden">
          <header class="shrink-0 flex items-center justify-between gap-3 min-h-12 pr-3 pl-4 border-b border-border">
            <span class="text-md font-semibold">Template</span>
            <span
              class={['inline-flex items-center gap-1.5 text-sm font-medium', statusColor(summary().status)]}
              title="Your template is rendered with each sample to catch missing, empty or broken parts."
            >
              <Icon name={statusIcon(summary().status)} size={13} />
              {summary().text}
            </span>
          </header>
          <TemplateEditor
            label={activeMeta().editorLabel}
            value={activeValue()}
            marks={marks()}
            onInput={updateActive}
            ref={(api) => (editor = api)}
          />
          <Show when={problems().length > 0}>
            <div class="shrink-0 border-t border-border py-2 px-3 flex flex-col max-h-[180px] overflow-auto">
              <div class="pt-0.5 px-1 pb-1 text-fg-muted text-xs">On {selected().name}</div>
              <For each={problems()}>
                {(problem: TemplateProblem) => (
                  <button
                    type="button"
                    class={[
                      'flex items-center gap-2 w-full min-h-7 px-1 border-0 rounded-sm bg-transparent text-sm text-left hover:not-disabled:bg-hover disabled:cursor-default disabled:opacity-100',
                      statusColor(problem.severity)
                    ]}
                    disabled={problem.start === undefined}
                    onClick={() => problem.start !== undefined && editor?.select(problem.start, problem.end ?? problem.start)}
                  >
                    <Icon name={statusIcon(problem.severity)} size={13} />
                    <span class="flex-1 text-fg">{problem.message}</span>
                  </button>
                )}
              </For>
            </div>
          </Show>
        </section>

        <section class="flex flex-col min-w-0 min-h-[320px] min-[1101px]:min-h-0 border border-border rounded-md bg-raised overflow-hidden">
          <header class="shrink-0 flex items-center justify-between gap-3 min-h-12 pr-3 pl-4 border-b border-border">
            <span class="text-md font-semibold">Preview</span>
            <div class="flex items-center gap-2">
              <Button variant="secondary" disabled={!selected().text} onClick={() => void copy()}>
                {copied() ? 'Copied' : 'Copy BBCode'}
              </Button>
            </div>
          </header>
          <div class="shrink-0 flex flex-wrap items-stretch gap-x-3.5 px-4 border-b border-border" role="tablist" aria-label="Sample">
            <span class="flex items-center text-fg-muted text-xs whitespace-nowrap">Sample:</span>
            <For each={check().samples}>
              {(sample) => (
                <button
                  type="button"
                  role="tab"
                  class="relative inline-flex items-center gap-1.5 h-9 p-0 border-0 border-b-2 border-transparent rounded-none bg-transparent text-fg-secondary text-sm whitespace-nowrap hover:not-disabled:border-b-border-strong hover:not-disabled:text-fg aria-selected:border-b-accent aria-selected:text-fg aria-selected:font-medium aria-selected:hover:not-disabled:border-b-accent"
                  aria-selected={ariaBool(sample.id === selected().id)}
                  onClick={() => setSelectedId(sample.id)}
                  title={`Preview the template with ${sample.name.toLowerCase()} data`}
                >
                  {sample.name}
                  <Show when={sampleStatus(sample) !== 'ok'}>
                    <span
                      role="img"
                      class={['size-[7px] rounded-full bg-current', statusColor(sampleStatus(sample))]}
                      aria-label={`has ${sampleStatus(sample)}s`}
                    />
                  </Show>
                </button>
              )}
            </For>
          </div>

          <div class="flex flex-1 min-h-0 bg-surface">
            <div
              class="font-mono bbcode-preview flex-1 py-3 px-4 border-0 rounded-none bg-transparent overflow-auto"
              innerHTML={renderBbcode(selected().text)}
            />
          </div>
        </section>
      </div>

      <DescriptionTemplateHelp
        kind={kind()}
        template={activeValue()}
        sampleName={selected().name}
        context={context()}
        onInsert={(text) => editor?.insert(text)}
        onWrap={(before, after, options) => editor?.wrap(before, after, options)}
      />

      <div class="flex items-center justify-between gap-4 px-4 py-3 border border-border rounded-md bg-raised">
        <div class="flex flex-col gap-0.5 min-w-0">
          <span class="text-sm font-medium text-fg">Include &ldquo;Uploaded with gravlax&rdquo; footer</span>
          <span class="text-xs text-fg-secondary">
            Appends the Gravlax version line to release and transcode descriptions. Helps spot new uploads and catch bugs.
          </span>
        </div>
        <Toggle
          on={props.value.includeFooter}
          onChange={(on) => props.onChange({ ...props.value, includeFooter: on })}
          label="Include Uploaded with gravlax footer"
        />
      </div>
    </div>
  )
}
