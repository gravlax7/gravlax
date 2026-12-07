import { BBCODE_TAGS, parseBbcode, type BbNode, type BbTag } from './parse'

export interface BbcodeIssue {
  severity: 'error' | 'warning'
  /** Stable kind, so callers can tell issues apart without matching messages. */
  code: 'unclosed' | 'attribute' | 'image-url' | 'label' | 'unknown-tag' | 'stray-close' | 'nesting' | 'list-marker' | 'link' | 'lookup-id'
  message: string
  start: number
  end: number
}

const SWALLOWS = new Set(['hide', 'spoiler', 'mature', 'quote', 'code', 'pre', 'plain'])
const LABELLED = new Set(['hide', 'spoiler', 'mature', 'quote', 'url', 'img', 'pad', 'size', 'inlinesize', 'color', 'colour', 'align'])
const LOOKUP_TAGS = new Set(['torrent', 'collage', 'forum', 'thread', 'pl'])
const MAX_DEPTH = 8

const CSS_COLORS = new Set(
  ('aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood ' +
    'cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod darkgray ' +
    'darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen ' +
    'darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue ' +
    'firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey honeydew ' +
    'hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan ' +
    'lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray ' +
    'lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine mediumblue ' +
    'mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise mediumvioletred ' +
    'midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid ' +
    'palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum powderblue purple red ' +
    'rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue slateblue slategray ' +
    'slategrey snow springgreen steelblue tan teal thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen').split(' ')
)

const URL_HOST = String.raw`(?:\w+(?::\w+)?@)?(?:\d{1,3}(?:\.\d{1,3}){3}|localhost|(?:[a-z0-9\-_]+\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{2,59}))(?::\d{1,5})?`
const URL_PATH = String.raw`(?:\/[0-9a-z\-_.,&=@~%\/:;()+|!]*)?`
const URL_TAIL = String.raw`(?:\?[^\s#]*)?(?:#\S*)?$`
/** Gazelle's `valid_url`, which decides whether a link or image renders. */
export const VALID_URL = new RegExp(`^(?:https?|ftps?|irc):\\/\\/${URL_HOST}${URL_PATH}${URL_TAIL}`, 'i')
export const VALID_IMAGE_URL = new RegExp(
  `^https?:\\/\\/${URL_HOST}\\/[0-9a-z\\-_.,&=@~%\\/:;()+|!]+\\.(?:avif|bmp|gif|jpe?g|png|svg|tiff|webp)${URL_TAIL}`,
  'i'
)

/** Why a tag's value makes Gazelle print the tag as text, or null when it is fine. */
export function badAttribute(tag: Pick<BbTag, 'name' | 'attr'>): string | null {
  if (tag.attr !== undefined && !LABELLED.has(tag.name)) {
    return `[${tag.name}] does not take a value.`
  }
  const value = tag.attr?.trim().toLowerCase()
  switch (tag.name) {
    case 'size':
    case 'inlinesize':
      return value && /^(?:[1-9]|10)$/.test(value) ? null : `[${tag.name}] needs a size from 1 to 10.`
    case 'color':
    case 'colour':
      return value && (/^#[0-9a-f]{6}$/.test(value) || CSS_COLORS.has(value))
        ? null
        : `[${tag.name}] needs a color name or a six-digit #rrggbb code.`
    case 'align':
      return value === 'left' || value === 'center' || value === 'right' ? null : '[align] takes left, center or right.'
    default:
      return null
  }
}

export function lintBbcode(src: string): BbcodeIssue[] {
  const issues: BbcodeIssue[] = []
  let deepReported = false

  const walk = (nodes: BbNode[], depth: number): void => {
    for (const node of nodes) {
      if (node.type === 'text') {
        scanText(node.value, node.start, issues)
      } else if (node.type === 'list') {
        for (const item of node.items) walk(item, depth + 1)
      } else {
        checkTag(node, issues)
        if (depth + 1 > MAX_DEPTH && !deepReported) {
          deepReported = true
          issues.push({
            severity: 'warning',
            code: 'nesting',
            message: `Tags nest more than ${MAX_DEPTH} deep. Trackers drop content nested too deep.`,
            start: node.start,
            end: node.openEnd
          })
        }
        walk(node.children, depth + 1)
      }
    }
  }

  walk(parseBbcode(src), 0)
  return issues.sort((a, b) => a.start - b.start)
}

function checkTag(tag: BbTag, issues: BbcodeIssue[]): void {
  const at = { start: tag.start, end: tag.openEnd }
  if (tag.unclosed && tag.name !== 'n') {
    issues.push({
      severity: 'error',
      code: 'unclosed',
      message: SWALLOWS.has(tag.name)
        ? `[${tag.name}] is never closed, so it swallows everything after it.`
        : `[${tag.name}] is never closed with [/${tag.name}].`,
      ...at
    })
  }

  const bad = badAttribute(tag)
  if (bad) issues.push({ severity: 'error', code: 'attribute', message: `${bad} It will show as text.`, ...at })

  if (tag.name === 'mature' && !tag.attr?.trim()) {
    issues.push({ severity: 'error', code: 'label', message: '[mature] needs a description, like [mature=Cover art].', ...at })
  }

  if (tag.name === 'img') {
    const url = (tag.attr ?? tag.raw ?? '').trim()
    if (!VALID_IMAGE_URL.test(url)) {
      issues.push({
        severity: 'error',
        code: 'image-url',
        message: 'Image addresses must be full web addresses ending in an image file type, or the tag shows as text.',
        ...at
      })
    } else if (!/^https:\/\//i.test(url)) {
      issues.push({
        severity: 'warning',
        code: 'image-url',
        message: 'Use https:// for image addresses; http:// images do not load in preview.',
        ...at
      })
    }
  }

  if (tag.name === 'url') {
    const url = (tag.attr ?? tag.raw ?? '').trim()
    if (!/^https?:\/\//i.test(url)) {
      issues.push({ severity: 'warning', code: 'link', message: 'Links should start with http:// or https://.', ...at })
    } else if (!VALID_URL.test(url)) {
      issues.push({ severity: 'warning', code: 'link', message: 'Trackers may not accept this address as a link.', ...at })
    }
  }

  if (LOOKUP_TAGS.has(tag.name)) {
    const id = tag.children.map((c) => (c.type === 'text' ? c.value : '')).join('').trim()
    const ok = tag.name === 'thread' ? /^\d+(?::\d+)?$/.test(id) : /^\d+$/.test(id)
    if (!ok) {
      issues.push({ severity: 'warning', code: 'lookup-id', message: `[${tag.name}] takes a numeric ID.`, ...at })
    }
  }
}

function scanText(text: string, offset: number, issues: BbcodeIssue[]): void {
  for (const match of text.matchAll(/\[(\/)?([a-zA-Z*#]+)(=[^\]\n]*)?\]?/g)) {
    const name = match[2]!.toLowerCase()
    const start = offset + match.index
    const end = start + match[0].length
    if (match[1]) {
      if (BBCODE_TAGS.has(name) && match[0].endsWith(']')) {
        issues.push({ severity: 'warning', code: 'stray-close', message: `[/${name}] has no opening tag and shows as text.`, start, end })
      }
    } else if (name === '*' || name === '#') {
      if (match[0] === `[${name}]`) {
        issues.push({ severity: 'warning', code: 'list-marker', message: `[${name}] only makes a list item at the start of a line.`, start, end })
      }
    } else if (BBCODE_TAGS.has(name) && match[3] !== undefined) {
      // A known tag that still did not parse: its value broke Gazelle's rules.
      issues.push({
        severity: 'error',
        code: 'label',
        message: LABELLED.has(name)
          ? `The value of [${name}=…] can't hold brackets, quotes or line breaks, so the tag shows as text.`
          : `[${name}=…] is malformed and shows as text.`,
        start,
        end
      })
    } else if (!BBCODE_TAGS.has(name) && match[3] === undefined && match[0].endsWith(']')) {
      issues.push({ severity: 'warning', code: 'unknown-tag', message: `[${name}] is not a tracker tag and shows as text.`, start, end })
    }
  }
}
