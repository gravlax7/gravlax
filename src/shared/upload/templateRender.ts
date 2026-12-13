export type TemplateContext = Record<string, unknown>

interface Span {
  start: number
  end: number
}

export type TemplateNode =
  | (Span & { type: 'text'; value: string })
  | (Span & { type: 'var'; path: string })
  | (Span & { type: 'if'; conds: string[]; then: TemplateNode[]; else: TemplateNode[] })
  | (Span & { type: 'for'; item: string; list: string; body: TemplateNode[] })

const IF_TERM = '(?!and\\b)\\w+(?:\\.\\w+)*'
const IF_TAG = new RegExp(`^if\\s+(${IF_TERM}(?:\\s+and\\s+${IF_TERM})*)$`)

export interface TemplateError extends Span {
  message: string
}

/** Names a template may use. Each list maps to the fields of one of its items. */
export interface TemplateFields {
  names: readonly string[]
  lists: Readonly<Record<string, readonly string[]>>
}

/** Ties an output range to the template range that produced it. */
export interface OutputSegment extends Span {
  srcStart: number
  srcEnd: number
  /** Text segments map one to one; a variable maps to its whole tag. */
  literal: boolean
}

export interface RenderResult {
  text: string
  map: OutputSegment[]
  /** Variables that rendered empty with no `if` testing them. */
  emptyFields: Array<Span & { path: string }>
}

type Frame =
  | { kind: 'root'; nodes: TemplateNode[] }
  | { kind: 'if'; node: Extract<TemplateNode, { type: 'if' }>; nodes: TemplateNode[]; elseSeen: boolean }
  | { kind: 'for'; node: Extract<TemplateNode, { type: 'for' }>; nodes: TemplateNode[] }

export function parseTemplate(src: string, fields?: TemplateFields): { nodes: TemplateNode[]; errors: TemplateError[] } {
  const errors: TemplateError[] = []
  const root: TemplateNode[] = []
  const stack: Frame[] = [{ kind: 'root', nodes: root }]
  const top = (): Frame => stack[stack.length - 1]!
  const loopItems = (): Map<string, string> =>
    new Map(stack.flatMap((f) => (f.kind === 'for' ? [[f.node.item, f.node.list] as const] : [])))
  const listFields = (list: string): readonly string[] =>
    fields && Object.hasOwn(fields.lists, list) ? fields.lists[list]! : []

  const checkPath = (path: string, start: number, end: number, isPrint: boolean): void => {
    if (!fields) return
    const parts = path.split('.')
    const items = loopItems()
    const itemFields = [...items.values()].flatMap((l) => listFields(l))
    if (parts.length > 2) {
      errors.push({ start, end, message: unknownMessage(path, [...fields.names, ...itemFields]) })
      return
    }
    if (parts.length === 2) {
      const [head = '', field = ''] = parts
      const list = items.get(head)
      if (list !== undefined) {
        const allowed = listFields(list)
        if (!allowed.includes(field)) {
          errors.push({ start, end, message: unknownMessage(path, allowed.map((f) => `${head}.${f}`)) })
        }
        return
      }
      const loopDotted = [...items.entries()].flatMap(([k, l]) => listFields(l).map((f) => `${k}.${f}`))
      errors.push({ start, end, message: unknownMessage(path, [...fields.names, ...itemFields, ...loopDotted]) })
      return
    }

    const head = parts[0]!
    const list = items.get(head)
    if (list !== undefined) {
      if (isPrint) {
        const sample = listFields(list)[0] ?? 'title'
        errors.push({
          start,
          end,
          message: `"${head}" is a loop item. Print one of its fields, like {{ ${head}.${sample} }}.`
        })
      }
      return
    }
    if (isPrint && Object.hasOwn(fields.lists, head)) {
      errors.push({
        start,
        end,
        message: `"${head}" is a list. Loop over it with {% for item in ${head} %} … {% endfor %}.`
      })
      return
    }
    if (fields.names.includes(head) || itemFields.includes(head)) return
    const loopOnly = Object.values(fields.lists).some((l) => l.includes(head))
    errors.push({
      start,
      end,
      message: loopOnly
        ? `"${head}" only exists inside a {% for %} loop.`
        : unknownMessage(head, [...fields.names, ...itemFields, ...items.keys()])
    })
  }

  let i = 0
  while (i < src.length) {
    const open = nextOpen(src, i)
    if (open < 0) {
      top().nodes.push({ type: 'text', value: src.slice(i), start: i, end: src.length })
      break
    }
    const isVar = src.startsWith('{{', open)
    const close = src.indexOf(isVar ? '}}' : '%}', open + 2)
    const alone = !isVar && close >= 0 ? standaloneLine(src, i, open, close + 2) : null
    const textEnd = alone?.start ?? open
    if (textEnd > i) top().nodes.push({ type: 'text', value: src.slice(i, textEnd), start: i, end: textEnd })

    if (close < 0) {
      errors.push({ start: open, end: open + 2, message: `${isVar ? '{{' : '{%'} is never closed.` })
      top().nodes.push({ type: 'text', value: src.slice(open), start: open, end: src.length })
      break
    }
    const end = close + 2
    const body = src.slice(open + 2, close).trim()
    i = alone?.end ?? end

    if (isVar) {
      if (!/^\w+(?:\.\w+)*$/.test(body)) {
        errors.push({ start: open, end, message: body ? `"${body}" is not a field name.` : 'Empty {{ }}.' })
        continue
      }
      checkPath(body, open, end, true)
      top().nodes.push({ type: 'var', path: body, start: open, end })
      continue
    }

    const frame = top()
    const ifMatch = IF_TAG.exec(body)
    const forMatch = /^for\s+(\w+)\s+in\s+(\w+)$/.exec(body)
    if (ifMatch) {
      const conds = ifMatch[1]!.split(/\s+and\s+/)
      for (const cond of conds) checkPath(cond, open, end, false)
      const node = { type: 'if' as const, conds, then: [], else: [], start: open, end }
      frame.nodes.push(node)
      stack.push({ kind: 'if', node, nodes: node.then, elseSeen: false })
    } else if (forMatch) {
      const [, item, list] = forMatch as unknown as [string, string, string]
      if (fields && !Object.hasOwn(fields.lists, list)) {
        errors.push({ start: open, end, message: unknownMessage(list, Object.keys(fields.lists)) })
      }
      const node = { type: 'for' as const, item, list, body: [], start: open, end }
      frame.nodes.push(node)
      stack.push({ kind: 'for', node, nodes: node.body })
    } else if (body === 'else') {
      if (frame.kind !== 'if' || frame.elseSeen) {
        errors.push({ start: open, end, message: '{% else %} must sit inside an {% if %} block, once.' })
      } else {
        frame.elseSeen = true
        frame.nodes = frame.node.else
      }
    } else if (body === 'endif' || body === 'endfor') {
      const kind = body === 'endif' ? 'if' : 'for'
      if (frame.kind !== kind) {
        errors.push({ start: open, end, message: `{% ${body} %} has no matching {% ${kind} %}.` })
      } else {
        frame.node.end = end
        stack.pop()
      }
    } else {
      errors.push({
        start: open,
        end,
        message: /^(?:if|for)\b/.test(body)
          ? `"{% ${body} %}" is malformed. Use {% if field %} or {% for item in list %}.`
          : `Unknown tag "{% ${body} %}". Use if, else, endif, for or endfor.`
      })
    }
  }

  for (const frame of stack.slice(1)) {
    if (frame.kind === 'root') continue
    errors.push({
      start: frame.node.start,
      end: frame.node.end,
      message: `{% ${frame.kind} %} is never closed with {% end${frame.kind} %}.`
    })
  }
  errors.sort((a, b) => a.start - b.start)
  return { nodes: root, errors }
}

export function renderTemplate(nodes: TemplateNode[], ctx: TemplateContext): RenderResult {
  const result: RenderResult = { text: '', map: [], emptyFields: [] }
  const reported = new Set<number>()
  const emit = (value: string, node: TemplateNode, literal: boolean): void => {
    if (!value) return
    const start = result.text.length
    result.text += value
    result.map.push({ start, end: result.text.length, srcStart: node.start, srcEnd: node.end, literal })
  }

  const walk = (list: TemplateNode[], scope: TemplateContext, guards: ReadonlySet<string>): void => {
    for (const node of list) {
      switch (node.type) {
        case 'text':
          emit(node.value, node, true)
          break
        case 'var': {
          const value = resolve(node.path, scope)
          const text = value == null ? '' : String(value)
          if (!text && !guards.has(node.path) && !reported.has(node.start)) {
            reported.add(node.start)
            result.emptyFields.push({ path: node.path, start: node.start, end: node.end })
          }
          emit(text, node, false)
          break
        }
        case 'if': {
          const pass = node.conds.every((cond) => isTruthy(resolve(cond, scope)))
          walk(pass ? node.then : node.else, scope, pass ? new Set([...guards, ...node.conds]) : guards)
          break
        }
        case 'for': {
          const items = resolve(node.list, scope)
          if (!Array.isArray(items)) break
          for (const item of items) {
            const loopScope: TemplateContext = { ...scope, [node.item]: item }
            if (item && typeof item === 'object' && !Array.isArray(item)) Object.assign(loopScope, item)
            walk(node.body, loopScope, guards)
          }
          break
        }
      }
    }
  }

  walk(nodes, ctx, new Set())
  return result
}

/** Template range behind an output range, or null when none of it came from the template. */
export function sourceRange(map: OutputSegment[], start: number, end: number): Span | null {
  const first = map.find((s) => s.end > start)
  if (!first) return null
  const last = [...map].reverse().find((s) => s.start < Math.max(end, start + 1)) ?? first
  const from = first.literal ? first.srcStart + Math.max(0, start - first.start) : first.srcStart
  const to = last.literal ? last.srcStart + Math.min(last.end, end) - last.start : last.srcEnd
  return { start: from, end: Math.max(to, from + 1) }
}

/**
 * A `{% %}` tag alone on its line takes the whole line with it, so templates
 * can put each tag on its own line without leaving blank lines behind.
 */
function standaloneLine(src: string, from: number, open: number, end: number): Span | null {
  const lineStart = src.lastIndexOf('\n', open - 1) + 1
  if (lineStart < from || !/^[ \t]*$/.test(src.slice(lineStart, open))) return null
  const newline = src.indexOf('\n', end)
  const lineEnd = newline < 0 ? src.length : newline
  if (!/^[ \t]*\r?$/.test(src.slice(end, lineEnd))) return null
  return { start: lineStart, end: newline < 0 ? src.length : newline + 1 }
}

function nextOpen(src: string, from: number): number {
  const brace = src.indexOf('{{', from)
  const tag = src.indexOf('{%', from)
  if (brace < 0) return tag
  if (tag < 0) return brace
  return Math.min(brace, tag)
}

function resolve(path: string, ctx: TemplateContext): unknown {
  let cur: unknown = ctx
  for (const part of path.split('.')) {
    if (cur == null || typeof cur !== 'object' || Array.isArray(cur) || !Object.hasOwn(cur, part)) {
      return undefined
    }
    cur = (cur as Record<string, unknown>)[part]
  }
  return cur
}

function isTruthy(value: unknown): boolean {
  if (value == null) return false
  if (typeof value === 'boolean') return value
  if (typeof value === 'number') return value !== 0 && !Number.isNaN(value)
  if (typeof value === 'string') return value.length > 0
  if (Array.isArray(value)) return value.length > 0
  return true
}

function unknownMessage(name: string, candidates: readonly string[]): string {
  const close = candidates
    .map((c) => ({ c, d: distance(name, c) }))
    .filter((x) => x.d <= 2)
    .sort((a, b) => a.d - b.d)[0]
  return close ? `Unknown field "${name}". Did you mean "${close.c}"?` : `Unknown field "${name}".`
}

function distance(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    const row = [i]
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(prev[j]! + 1, row[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1))
    }
    prev = row
  }
  return prev[b.length]!
}
