/**
 * BBCode tree built the way Gazelle's parser reads it: unknown tags stay text,
 * a tag with no closer runs to the end of its parent, and code-like tags keep
 * their content unparsed.
 */

export const BBCODE_TAGS = new Set([
  'b', 'i', 'u', 's', 'important', 'size', 'inlinesize', 'color', 'colour', 'align', 'pad', 'box',
  'hr', 'url', 'img', 'quote', 'hide', 'spoiler', 'mature', 'code', 'pre', 'plain', 'tex',
  'user', 'artist', 'rule', 'torrent', 'collage', 'forum', 'thread', 'pl', 'headline', 'n'
])

/** Content kept as is. `url` and `img` only when the address is the content. */
const RAW_TAGS = new Set(['code', 'pre', 'plain', 'tex'])

/** Gazelle's opening tag: letters, `*` or `#`, and an optional value free of newlines, quotes and brackets. */
const OPEN_TAG = /\[([a-zA-Z*#]+)(?:=((?:[^\n'"[\]]|\[\d*\])+))?\]/y
const ANY_TAG = /\[(\/)?([a-zA-Z*#]+)(?:=(?:[^\n'"[\]]|\[\d*\])+)?\]/g

interface Span {
  start: number
  end: number
}

export interface BbTag extends Span {
  type: 'tag'
  name: string
  attr?: string
  /** End of the opening tag. */
  openEnd: number
  /** Start of the closing tag, or the end of the parent when there is none. */
  contentEnd: number
  unclosed: boolean
  children: BbNode[]
  raw?: string
}

export type BbNode =
  | (Span & { type: 'text'; value: string })
  | BbTag
  | (Span & { type: 'list'; ordered: boolean; items: BbNode[][] })

export function parseBbcode(src: string): BbNode[] {
  return parseRange(src, 0, src.length)
}

function parseRange(src: string, from: number, to: number): BbNode[] {
  const nodes: BbNode[] = []
  let textStart = from
  const flush = (until: number): void => {
    if (until > textStart) nodes.push({ type: 'text', value: src.slice(textStart, until), start: textStart, end: until })
  }

  let i = from
  while (i < to) {
    const at = src.indexOf('[', i)
    if (at < 0 || at >= to) break

    const marker = src.slice(at, at + 3)
    if ((marker === '[*]' || marker === '[#]') && (at === 0 || src[at - 1] === '\n')) {
      flush(at)
      const list = parseList(src, at, to, marker)
      nodes.push(list)
      i = textStart = list.end
      continue
    }

    OPEN_TAG.lastIndex = at
    const match = OPEN_TAG.exec(src)
    const name = match?.[1]?.toLowerCase() ?? ''
    if (!match || at + match[0].length > to || !BBCODE_TAGS.has(name)) {
      i = at + 1
      continue
    }

    flush(at)
    const attr = match[2]
    const openEnd = at + match[0].length
    if (name === 'hr' || name === 'n' || (name === 'img' && attr !== undefined)) {
      nodes.push({ type: 'tag', name, attr, start: at, end: openEnd, openEnd, contentEnd: openEnd, unclosed: false, children: [] })
      i = textStart = openEnd
      continue
    }

    const raw = RAW_TAGS.has(name) || ((name === 'url' || name === 'img') && attr === undefined)
    const close = findClose(src, name, openEnd, to, raw)
    const contentEnd = close?.start ?? to
    nodes.push({
      type: 'tag',
      name,
      attr,
      start: at,
      end: close?.end ?? to,
      openEnd,
      contentEnd,
      unclosed: !close,
      children: raw ? [] : parseRange(src, openEnd, contentEnd),
      raw: raw ? src.slice(openEnd, contentEnd) : undefined
    })
    i = textStart = close?.end ?? to
  }
  flush(to)
  return nodes
}

function findClose(src: string, name: string, from: number, to: number, raw: boolean): Span | null {
  let depth = 1
  ANY_TAG.lastIndex = from
  for (let match = ANY_TAG.exec(src); match && match.index < to; match = ANY_TAG.exec(src)) {
    if (match.index + match[0].length > to) break
    const tag = match[2]!.toLowerCase()
    if (!raw && !match[1] && RAW_TAGS.has(tag)) {
      const innerClose = findClose(src, tag, match.index + match[0].length, to, true)
      if (!innerClose) return null
      ANY_TAG.lastIndex = innerClose.end
      continue
    }
    if (tag !== name) continue
    if (match[1] && match[0].length === name.length + 3) {
      depth -= 1
      if (depth === 0) return { start: match.index, end: match.index + match[0].length }
    } else if (!match[1] && !raw) {
      depth += 1
    }
  }
  return null
}

/** A list runs while each following line starts with the same marker. */
function parseList(src: string, at: number, to: number, marker: string): BbNode {
  const items: BbNode[][] = []
  let pos = at
  while (pos < to && src.startsWith(marker, pos)) {
    const lineEnd = src.indexOf('\n', pos)
    const itemEnd = lineEnd < 0 || lineEnd > to ? to : lineEnd
    items.push(parseRange(src, pos + marker.length, itemEnd))
    pos = itemEnd < to ? itemEnd + 1 : to
  }
  return { type: 'list', ordered: marker === '[#]', items, start: at, end: pos }
}
