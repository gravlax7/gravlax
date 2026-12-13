import { For, Match, Show, Switch, createEffect, createMemo, createSignal, onSettled } from 'solid-js'
import {
  ALBUM_TEMPLATE_FIELDS,
  buildAlbumTemplateAiPrompt
} from '@shared/upload/albumDescription'
import {
  RELEASE_TEMPLATE_FIELDS,
  TRANSCODE_TEMPLATE_FIELDS,
  buildReleaseTemplateAiPrompt,
  buildTranscodeTemplateAiPrompt,
  type DescriptionTemplateKind
} from '@shared/upload/releaseDescription'
import type { TemplateField } from '@shared/upload/templateCheck'
import type { TemplateContext } from '@shared/upload/templateRender'
import { Button, Icon, ariaBool } from '../ui'
import type { TemplateEditorApi } from '../components/TemplateEditor'

type HelpTab = 'fields' | 'syntax' | 'bbcode' | 'prompt'
type WrapOptions = Parameters<TemplateEditorApi['wrap']>[2]

const HELP_TABS: Array<{ id: HelpTab; label: string }> = [
  { id: 'fields', label: 'Fields' },
  { id: 'syntax', label: 'Syntax' },
  { id: 'bbcode', label: 'BBCode' },
  { id: 'prompt', label: 'AI prompt' }
]

const ALBUM_TRACK_LOOP =
  '{% for track in tracks %}\n[b]{{ number }}.[/b] {% if various_artists and track_artist_bbcode %}{{ track_artist_bbcode }} – {% endif %}{{ title }}{% if duration %} [i]({{ duration }})[/i]{% endif %}\n{% endfor %}\n'
const AUDIO_TRACK_LOOP =
  '{% for track in tracks %}\n{{ number }}. {{ title }}{% if duration %} [i]({{ duration }})[/i]{% endif %}{% if bit_depth and sample_rate %} [{{ bit_depth }} bit / {{ sample_rate }} kHz]{% endif %}\n{% endfor %}\n'
const DISC_HEADING = '{% if disc_start %}\n\n[b]Disc {{ disc }}[/b]\n{% endif %}\n'

/** Fields that are always populated for each description type; everything else inserts guarded. */
const ALWAYS_SET: Record<DescriptionTemplateKind, ReadonlySet<string>> = {
  album: new Set(['artist', 'artist_bbcode', 'album', 'tracklist', 'number', 'title', 'disc']),
  release: new Set(['spectrals', 'version', 'number', 'title', 'disc']),
  transcode: new Set(['source_torrent', 'transcode_process', 'format', 'encoding', 'version', 'number', 'title'])
}

const WRAP_GUARDS = new Set(['various_artists', 'mixed_audio'])

const FIELDS_BY_KIND: Record<DescriptionTemplateKind, TemplateField[]> = {
  album: ALBUM_TEMPLATE_FIELDS,
  release: RELEASE_TEMPLATE_FIELDS,
  transcode: TRANSCODE_TEMPLATE_FIELDS
}

interface SnippetItem {
  code: string
  desc: string
  insert?: string
  wrap?: [before: string, after: string, options?: WrapOptions]
}

const CORE_SYNTAX: SnippetItem[] = [
  {
    code: '{{ field }}',
    desc: 'Insert a field',
    wrap: ['{{ ', ' }}', { placeholder: 'field' }]
  },
  {
    code: '{% if field %}…{% endif %}',
    desc: 'Show only when set',
    wrap: ['{% if field %}', '{% endif %}', { selectInBefore: 'field' }]
  },
  {
    code: '{% if a and b %}…{% endif %}',
    desc: 'Require two fields',
    wrap: ['{% if a and b %}', '{% endif %}', { selectInBefore: 'a and b' }]
  },
  {
    code: '{% if field %}…{% else %}…{% endif %}',
    desc: 'Fallback when empty',
    wrap: ['{% if field %}', '{% else %}{% endif %}', { selectInBefore: 'field' }]
  }
]

const KIND_SYNTAX: Record<DescriptionTemplateKind, SnippetItem[]> = {
  album: [
    ...CORE_SYNTAX,
    {
      code: '{% for track in tracks %}…{% endfor %}',
      desc: 'Repeat once per track',
      insert: ALBUM_TRACK_LOOP
    },
    {
      code: '{% if disc_start %}…{% endif %}',
      desc: 'Disc heading on multi-disc albums',
      insert: DISC_HEADING
    },
    {
      code: '{% if various_artists and track_artist_bbcode %}…',
      desc: 'Show track artist on compilations',
      insert: '{% if various_artists and track_artist_bbcode %}{{ track_artist_bbcode }} – {% endif %}'
    }
  ],
  release: [
    ...CORE_SYNTAX,
    {
      code: '{% for track in tracks %}…{% endfor %}',
      desc: 'Repeat once per track',
      insert: AUDIO_TRACK_LOOP
    },
    {
      code: '{% if disc_start %}…{% endif %}',
      desc: 'Disc heading on multi-disc albums',
      insert: DISC_HEADING
    },
    {
      code: '{% if mixed_audio %}…{% else %}…{% endif %}',
      desc: 'Different layout for mixed vs uniform audio',
      insert:
        '{% if mixed_audio %}\n{{ audio_details }}\n{% else %}\n{% if bit_depth and sample_rate %}[b]{{ bit_depth }} bit / {{ sample_rate }} kHz[/b]{% endif %}\n{% endif %}\n'
    }
  ],
  transcode: [
    ...CORE_SYNTAX,
    {
      code: '{% for track in tracks %}…{% endfor %}',
      desc: 'Repeat per track (FLAC conversions)',
      insert: AUDIO_TRACK_LOOP
    },
    {
      code: '{% if audio_details %}…{% endif %}',
      desc: 'Show audio details only for FLAC',
      insert: '{% if audio_details %}\n{{ audio_details }}\n{% endif %}\n'
    },
    {
      code: '{% if mixed_audio %}…{% else %}…{% endif %}',
      desc: 'Different layout for mixed-rate FLACs',
      insert:
        '{% if mixed_audio %}\n{{ audio_details }}\n{% else %}\n{% if bit_depth and sample_rate %}[b]{{ bit_depth }} bit / {{ sample_rate }} kHz[/b]{% endif %}\n{% endif %}\n'
    }
  ]
}

const SHARED_BBCODE_HEAD: SnippetItem[] = [
  { code: '[b]…[/b]', desc: 'Bold', wrap: ['[b]', '[/b]'] },
  { code: '[i]…[/i]', desc: 'Italic', wrap: ['[i]', '[/i]'] },
  { code: '[u]…[/u]', desc: 'Underline', wrap: ['[u]', '[/u]'] },
  { code: '[s]…[/s]', desc: 'Strike', wrap: ['[s]', '[/s]'] },
  { code: '[size=3]…[/size]', desc: 'Text size (1–10)', wrap: ['[size=3]', '[/size]'] },
  { code: '[color=#2E86C1]…[/color]', desc: 'Color (name or #rrggbb)', wrap: ['[color=#2E86C1]', '[/color]'] },
  { code: '[align=center]…[/align]', desc: 'Left, center, or right', wrap: ['[align=center]', '[/align]'] }
]

const SHARED_BBCODE_TAIL: SnippetItem[] = [
  {
    code: '[url=…]…[/url]',
    desc: 'Web link',
    wrap: ['[url=https://]', '[/url]', { selectInBefore: 'https://' }]
  },
  {
    code: '[hide=Label]…[/hide]',
    desc: 'Collapsible block',
    wrap: ['[hide=Label]', '[/hide]', { selectInBefore: 'Label' }]
  },
  { code: '[quote]…[/quote]', desc: 'Quote block', wrap: ['[quote]', '[/quote]'] },
  { code: '[*]', desc: 'Bullet item (line start)', insert: '[*] ' },
  { code: '[#]', desc: 'Numbered item (line start)', insert: '[#] ' },
  { code: '[hr]', desc: 'Divider line', insert: '[hr]\n' }
]

const ARTIST_SNIPPET: SnippetItem = { code: '[artist]…[/artist]', desc: 'Artist link', wrap: ['[artist]', '[/artist]'] }
const CODE_SNIPPET: SnippetItem = { code: '[code]…[/code]', desc: 'Code / command block', wrap: ['[code]', '[/code]'] }

function bbcodeForKind(kind: DescriptionTemplateKind): SnippetItem[] {
  return [...SHARED_BBCODE_HEAD, kind === 'album' ? ARTIST_SNIPPET : CODE_SNIPPET, ...SHARED_BBCODE_TAIL]
}

export function DescriptionTemplateHelp(props: {
  kind: DescriptionTemplateKind
  template: string
  sampleName: string
  context: TemplateContext
  onInsert: (text: string) => void
  onWrap: TemplateEditorApi['wrap']
}) {
  let copiedTimer: number | undefined
  const [open, setOpen] = createSignal(false)
  const [tab, setTab] = createSignal<HelpTab>('fields')
  const [promptCopied, setPromptCopied] = createSignal(false)

  onSettled(() => () => {
    if (copiedTimer !== undefined) window.clearTimeout(copiedTimer)
  })

  createEffect(
    () => props.kind,
    () => {
      if (copiedTimer !== undefined) {
        window.clearTimeout(copiedTimer)
        copiedTimer = undefined
      }
      setPromptCopied(false)
    }
  )

  const fields = createMemo(() => FIELDS_BY_KIND[props.kind])
  const primaryFields = createMemo(() => fields().filter((f) => !f.track))
  const trackFields = createMemo(() => fields().filter((f) => f.track))
  const syntaxSnippets = createMemo(() => KIND_SYNTAX[props.kind])
  const bbcodeSnippets = createMemo(() => bbcodeForKind(props.kind))

  const fieldValue = (name: string, track: boolean | undefined): string => {
    const ctx = props.context
    const rows = Array.isArray(ctx.tracks) ? (ctx.tracks as Array<Record<string, string>>) : []
    const value = track ? rows.map((row) => row[name]).find(Boolean) : ctx[name]
    if (Array.isArray(value)) return value.length > 0 ? `${value.length} tracks` : ''
    return String(value ?? '').split('\n')[0] ?? ''
  }

  const insertField = (name: string): void => {
    if (name === 'tracks') {
      return props.onInsert(props.kind === 'album' ? ALBUM_TRACK_LOOP : AUDIO_TRACK_LOOP)
    }
    if (name === 'disc_start') return props.onInsert(DISC_HEADING)
    if (WRAP_GUARDS.has(name)) return props.onWrap(`{% if ${name} %}`, '{% endif %}')
    props.onInsert(ALWAYS_SET[props.kind].has(name) ? `{{ ${name} }}` : `{% if ${name} %}{{ ${name} }}{% endif %}`)
  }

  const fieldTitle = (name: string): string => {
    if (name === 'tracks') return 'Insert a {% for track in tracks %} loop'
    if (name === 'disc_start') return 'Insert a disc heading block'
    if (WRAP_GUARDS.has(name)) return `Wrap selection in {% if ${name} %} … {% endif %}`
    return ALWAYS_SET[props.kind].has(name) ? `Insert {{ ${name} }}` : `Insert {% if ${name} %}{{ ${name} }}{% endif %}`
  }

  const fieldColumnLabel = (): string => {
    switch (props.kind) {
      case 'album':
        return 'Album field'
      case 'release':
        return 'Release field'
      case 'transcode':
        return 'Transcode field'
    }
  }

  const syntaxRuleNote = (): string => {
    switch (props.kind) {
      case 'album':
        return 'Templates must include artist, album, and tracks. Wrap optional fields in {% if … %}.'
      case 'release':
        return 'Keep {{ spectrals }} so hosted spectrals replace it on submit. Wrap optional fields in {% if … %}.'
      case 'transcode':
        return 'Keep {{ source_torrent }} outside [url=…]; Gravlax replaces it on submit. Wrap optional fields in {% if … %}.'
    }
  }

  const applySnippet = (item: SnippetItem): void => {
    if (item.wrap) return props.onWrap(...item.wrap)
    if (item.insert !== undefined) props.onInsert(item.insert)
  }

  const aiPrompt = createMemo(() => {
    switch (props.kind) {
      case 'album':
        return buildAlbumTemplateAiPrompt(props.template)
      case 'release':
        return buildReleaseTemplateAiPrompt(props.template)
      case 'transcode':
        return buildTranscodeTemplateAiPrompt(props.template)
    }
  })

  const copyPrompt = async (): Promise<void> => {
    const text = aiPrompt()
    if (!text) return
    await window.gravlax.clipboard.writeText(text)
    setPromptCopied(true)
    if (copiedTimer !== undefined) window.clearTimeout(copiedTimer)
    copiedTimer = window.setTimeout(() => setPromptCopied(false), 1500)
  }

  const renderFieldRow = (field: TemplateField) => (
    <button
      type="button"
      role="listitem"
      class="grid grid-cols-[160px_minmax(0,1.4fr)_minmax(0,1fr)] gap-4 items-center min-h-[34px] px-4 border-0 rounded-none bg-transparent text-fg-secondary text-sm text-left hover:not-disabled:bg-hover"
      title={fieldTitle(field.name)}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => insertField(field.name)}
    >
      <span class="font-mono text-accent">{field.name}</span>
      <span>{field.description}</span>
      <span class="font-mono overflow-hidden text-fg-muted text-ellipsis whitespace-nowrap">
        {fieldValue(field.name, field.track) || '—'}
      </span>
    </button>
  )

  return (
    <section class="flex flex-col min-w-0 border border-border rounded-md bg-raised overflow-hidden shrink-0">
      <div
        class={[
          'shrink-0 flex flex-wrap items-center gap-x-3 pl-3 pr-4 border-b',
          open() ? 'border-border' : 'border-transparent'
        ]}
      >
        <button
          type="button"
          class="group inline-flex items-center gap-1.5 h-8 px-1.5 border-0 rounded-sm bg-transparent text-fg-secondary hover:not-disabled:bg-hover hover:not-disabled:text-fg"
          aria-expanded={ariaBool(open())}
          aria-label={open() ? 'Collapse template help' : 'Expand template help'}
          title={open() ? 'Collapse help' : 'Expand help'}
          onClick={() => setOpen((v) => !v)}
        >
          <Icon
            name="chevron-right"
            size={14}
            class="text-fg-muted transition-transform duration-120 ease-snappy group-aria-expanded:rotate-90"
          />
          <Icon name="help-circle" size={15} />
        </button>

        <div class="flex flex-wrap items-stretch gap-x-4" role="tablist" aria-label="Template help">
          <For each={HELP_TABS}>
            {(item) => {
              const isSelected = () => open() && tab() === item.id
              return (
                <button
                  type="button"
                  role="tab"
                  class="relative inline-flex items-center gap-1.5 min-h-12 p-0 border-0 border-b-2 border-transparent rounded-none bg-transparent text-fg-secondary text-md font-medium whitespace-nowrap hover:not-disabled:border-b-border-strong hover:not-disabled:text-fg aria-selected:border-b-accent aria-selected:text-fg aria-selected:font-semibold aria-selected:hover:not-disabled:border-b-accent"
                  aria-selected={ariaBool(isSelected())}
                  onClick={() => {
                    if (isSelected()) {
                      setOpen(false)
                    } else {
                      setTab(item.id)
                      setOpen(true)
                    }
                  }}
                >
                  {item.label}
                </button>
              )
            }}
          </For>
        </div>

        <Show when={open() && tab() !== 'prompt'}>
          <span class="ml-auto text-fg-muted text-sm">
            Click any item to insert it, or wrap selected text.
          </span>
        </Show>
      </div>

      <Show when={open()}>
        <Switch>
          <Match when={tab() === 'fields'}>
            <div class="flex flex-col py-1">
              <div
                class="grid grid-cols-[160px_minmax(0,1.4fr)_minmax(0,1fr)] gap-4 items-center min-h-7 px-4 text-fg-muted text-xs"
                aria-hidden="true"
              >
                <span>{fieldColumnLabel()}</span>
                <span>Meaning</span>
                <span>On {props.sampleName}</span>
              </div>
              <div class="flex flex-col" role="list">
                <For each={primaryFields()}>{renderFieldRow}</For>
              </div>
              <Show when={trackFields().length > 0}>
                <div class="flex items-baseline gap-2 mt-2 pt-3 px-4 pb-1 border-t border-border text-fg-secondary text-xs font-semibold tracking-[0.04em] uppercase">
                  <span>Track</span>
                  <span class="text-fg-muted font-normal tracking-normal normal-case">
                    {props.kind === 'transcode'
                      ? 'inside {% for track in tracks %} (FLAC conversions)'
                      : 'inside {% for track in tracks %}'}
                  </span>
                </div>
                <div class="flex flex-col" role="list">
                  <For each={trackFields()}>{renderFieldRow}</For>
                </div>
              </Show>
            </div>
          </Match>

          <Match when={tab() === 'syntax'}>
            <div class="flex flex-col py-1" role="list">
              <For each={syntaxSnippets()}>
                {(item) => (
                  <button
                    type="button"
                    role="listitem"
                    class="grid grid-cols-[minmax(220px,max-content)_minmax(0,1fr)] gap-4 items-center min-h-[34px] px-4 border-0 rounded-none bg-transparent text-fg-secondary text-sm text-left hover:not-disabled:bg-hover"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => applySnippet(item)}
                  >
                    <span class="font-mono text-info">{item.code}</span>
                    <span>{item.desc}</span>
                  </button>
                )}
              </For>
            </div>
            <div class="flex flex-wrap gap-x-5 gap-y-2 pt-2 px-4 pb-3 border-t border-border text-fg-muted text-xs">
              <span>A line with only a {'{% … %}'} tag leaves no blank line.</span>
              <span>{syntaxRuleNote()}</span>
            </div>
          </Match>

          <Match when={tab() === 'bbcode'}>
            <div class="grid grid-cols-[repeat(auto-fill,minmax(195px,1fr))] gap-2 py-3 px-4" role="list">
              <For each={bbcodeSnippets()}>
                {(item) => (
                  <button
                    type="button"
                    role="listitem"
                    class="flex flex-col items-start gap-0.5 py-2 px-3 border border-border rounded-sm bg-surface text-fg-secondary text-xs text-left hover:not-disabled:bg-hover hover:not-disabled:border-border-strong hover:not-disabled:text-fg"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => applySnippet(item)}
                  >
                    <span class="font-mono text-fg text-sm">{item.code}</span>
                    <span>{item.desc}</span>
                  </button>
                )}
              </For>
            </div>
            <div class="flex flex-wrap gap-x-5 gap-y-2 pt-2 px-4 pb-3 border-t border-border text-fg-muted text-xs">
              <span>Select text in the editor to wrap it. Close every tag you open.</span>
            </div>
          </Match>

          <Match when={tab() === 'prompt'}>
            <div class="flex flex-col">
              <div class="flex items-center justify-between gap-3 py-2.5 px-4 border-b border-border text-fg-secondary text-sm">
                <span>Copy this into an AI chat, then say what you want to change. It includes your current template and Gravlax's rules.</span>
                <Button variant="secondary" disabled={!aiPrompt()} onClick={() => void copyPrompt()}>
                  {promptCopied() ? 'Copied' : 'Copy prompt'}
                </Button>
              </div>
              <pre class="font-mono m-0 py-3 px-4 max-h-[300px] overflow-auto bg-surface text-fg-secondary text-xs leading-[1.6] whitespace-pre-wrap select-text">
                {aiPrompt()}
              </pre>
            </div>
          </Match>
        </Switch>
      </Show>
    </section>
  )
}
