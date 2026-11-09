import { createMemo } from 'solid-js'

export interface EditorMark {
  start: number
  end: number
  severity: 'error' | 'warning'
}

export interface TemplateEditorApi {
  insert: (text: string) => void
  select: (start: number, end: number) => void
}

const BB_TAG = /\[\/?[a-zA-Z*#]+(?:=[^\]\n]*)?\]/g
const TEMPLATE_TAG = /\{\{[\s\S]*?\}\}|\{%[\s\S]*?%\}/g

/**
 * A textarea over a coloured copy of its text. The copy shows template tags,
 * BBCode tags and problem marks; the textarea does the editing.
 */
export function TemplateEditor(props: {
  value: string
  marks: EditorMark[]
  label: string
  onInput: (value: string) => void
  ref?: (api: TemplateEditorApi) => void
}) {
  let input!: HTMLTextAreaElement
  let layer!: HTMLPreElement
  const html = createMemo(() => highlight(props.value, props.marks))

  const sync = (): void => {
    layer.scrollTop = input.scrollTop
    layer.scrollLeft = input.scrollLeft
  }

  const replace = (text: string, start: number, end: number): void => {
    input.focus()
    input.setRangeText(text, start, end, 'end')
    props.onInput(input.value)
    sync()
  }

  props.ref?.({
    insert: (text) => replace(text, input.selectionStart, input.selectionEnd),
    select: (start, end) => {
      input.focus()
      input.setSelectionRange(start, end)
      const line = props.value.slice(0, start).split('\n').length
      const lineHeight = Number.parseFloat(getComputedStyle(input).lineHeight) || 18
      input.scrollTop = Math.max(0, (line - 4) * lineHeight)
      sync()
    }
  })

  return (
    <div class="tpl-editor">
      <div class="tpl-code">
        <pre class="tpl-layer mono" ref={layer} aria-hidden="true" innerHTML={html()} />
        <textarea
          ref={input}
          class="tpl-input mono"
          aria-label={props.label}
          spellcheck="false"
          wrap="off"
          value={props.value}
          onInput={(e) => {
            props.onInput(e.currentTarget.value)
            sync()
          }}
          onScroll={sync}
          onKeyDown={(e) => {
            if (e.key !== 'Tab' || e.shiftKey || e.metaKey || e.ctrlKey || e.altKey) return
            e.preventDefault()
            replace('  ', input.selectionStart, input.selectionEnd)
          }}
        />
      </div>
    </div>
  )
}

function highlight(src: string, marks: EditorMark[]): string {
  const tokens: Array<{ start: number; end: number; cls: string }> = []
  let last = 0
  for (const match of src.matchAll(TEMPLATE_TAG)) {
    bbTokens(src, last, match.index, tokens)
    tokens.push({ start: match.index, end: match.index + match[0].length, cls: match[0].startsWith('{{') ? 'tpl-tok-var' : 'tpl-tok-tag' })
    last = match.index + match[0].length
  }
  bbTokens(src, last, src.length, tokens)

  const cuts = new Set([0, src.length])
  for (const range of [...tokens, ...marks]) {
    cuts.add(Math.max(0, Math.min(src.length, range.start)))
    cuts.add(Math.max(0, Math.min(src.length, range.end)))
  }
  const points = [...cuts].sort((a, b) => a - b)

  let out = ''
  for (let i = 0; i < points.length - 1; i++) {
    const from = points[i]!
    const to = points[i + 1]!
    const classes = [
      tokens.find((t) => t.start <= from && t.end >= to)?.cls,
      marks.some((m) => m.severity === 'error' && m.start <= from && m.end >= to) ? 'tpl-mark-error'
        : marks.some((m) => m.start <= from && m.end >= to) ? 'tpl-mark-warning' : undefined
    ].filter(Boolean)
    const text = escapeHtml(src.slice(from, to))
    out += classes.length ? `<span class="${classes.join(' ')}">${text}</span>` : text
  }
  // A trailing newline needs a character after it to take up a line.
  return `${out} `
}

function bbTokens(src: string, from: number, to: number, tokens: Array<{ start: number; end: number; cls: string }>): void {
  for (const match of src.slice(from, to).matchAll(BB_TAG)) {
    tokens.push({ start: from + match.index, end: from + match.index + match[0].length, cls: 'tpl-tok-bb' })
  }
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}
