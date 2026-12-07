import { badAttribute, VALID_IMAGE_URL } from './lint'
import { parseBbcode, type BbNode, type BbTag } from './parse'

/**
 * Offline HTML preview of BBCode, close to what Gazelle trackers show. Every
 * piece of text is escaped and only http(s) links render.
 */
export function renderBbcode(src: string): string {
  return renderNodes(parseBbcode(src))
}

function renderNodes(nodes: BbNode[], inLink = false): string {
  return nodes.map((node) => renderNode(node, inLink)).join('')
}

function renderNode(node: BbNode, inLink: boolean): string {
  if (node.type === 'text') return inLink ? escapeText(node.value) : linkify(node.value)
  if (node.type === 'list') {
    const tag = node.ordered ? 'ol' : 'ul'
    return `<${tag} class="postlist">${node.items.map((item) => `<li>${renderNodes(item, inLink).trim()}</li>`).join('')}</${tag}>`
  }
  return renderTag(node, inLink)
}

function renderTag(tag: BbTag, inLink: boolean): string {
  const childInLink = inLink || tag.name === 'url'
  const inner = tag.raw !== undefined ? escapeText(tag.raw) : renderNodes(tag.children, childInLink)
  const attr = tag.attr?.trim() ?? ''
  const openRaw = escapeText(`[${tag.name}${tag.attr !== undefined ? `=${attr}` : ''}]`)
  const closeRaw = tag.end > tag.contentEnd ? escapeText(`[/${tag.name}]`) : ''
  if (badAttribute(tag)) return `${openRaw}${inner}${closeRaw}`

  switch (tag.name) {
    case 'b':
    case 'important':
      return `<strong>${inner}</strong>`
    case 'i':
      return `<em>${inner}</em>`
    case 'u':
      return `<u>${inner}</u>`
    case 's':
      return `<s>${inner}</s>`
    case 'size':
    case 'inlinesize':
      return `<span class="size${attr}">${inner}</span>`
    case 'color':
    case 'colour':
      return `<span style="color: ${escapeAttr(attr.toLowerCase())}">${inner}</span>`
    case 'align':
      return `<div style="text-align: ${attr.toLowerCase()}">${inner}</div>`
    case 'box':
    case 'pad':
    case 'headline':
      return `<div>${inner}</div>`
    case 'hr':
      return '<hr>'
    case 'n':
      return ''
    case 'url': {
      const href = attr || tag.raw?.trim() || ''
      return !inLink && /^https?:\/\//i.test(href) ? link(href, inner) : inner
    }
    case 'img': {
      const url = (tag.attr ?? tag.raw ?? '').trim()
      return VALID_IMAGE_URL.test(url) && /^https:\/\//i.test(url)
        ? `<img src="${escapeAttr(url)}" alt="" loading="lazy" referrerpolicy="no-referrer">`
        : escapeText(tag.attr !== undefined ? `[img=${url}]` : `[img]${url}[/img]`)
    }
    case 'quote': {
      const name = attr.split('|')[0]?.trim()
      return `${name ? `<strong class="quoteheader">${escapeText(name)}</strong> wrote: ` : ''}<blockquote>${inner}</blockquote>`
    }
    case 'hide':
    case 'spoiler':
    case 'mature':
      return `<details><summary>${escapeText(attr || 'Hidden text')}</summary><blockquote>${inner}</blockquote></details>`
    case 'code':
      return `<code><pre>${inner}</pre></code>`
    case 'pre':
      return `<pre>${inner}</pre>`
    case 'artist':
    case 'user':
    case 'rule':
      return `<a>${inner}</a>`
    case 'plain':
      return inner
    default:
      // tex and tags that need the tracker's database.
      return `<code>${openRaw}${inner}${closeRaw}</code>`
  }
}

function link(href: string, label: string): string {
  return `<a href="${escapeAttr(href)}" target="_blank" rel="noreferrer noopener">${label}</a>`
}

/** Bare addresses become links; Gazelle trims trailing punctuation and unbalanced brackets. */
function linkify(text: string): string {
  let out = ''
  let last = 0
  for (const match of text.matchAll(/https?:\/\/[^\s[\]]+/gi)) {
    let url = match[0].replace(/[!,.?:]+$/, '')
    if (url.endsWith(')') && (url.match(/\(/g)?.length ?? 0) < (url.match(/\)/g)?.length ?? 0)) {
      url = url.slice(0, -1)
    }
    out += escapeText(text.slice(last, match.index)) + link(url, escapeText(url))
    last = match.index + url.length
  }
  return out + escapeText(text.slice(last))
}

function escapeText(text: string): string {
  return escapeAttr(text).replace(/\n/g, '<br>')
}

function escapeAttr(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}
