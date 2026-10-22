import { describe, expect, it } from 'vitest'
import { parseBbcode } from '../parse'
import { lintBbcode } from '../lint'
import { renderBbcode } from '../render'

const codes = (src: string): string[] => lintBbcode(src).map((issue) => `${issue.severity}:${issue.code}`)

describe('parseBbcode', () => {
  it('runs an unclosed tag to the end of its parent, like Gazelle', () => {
    const [bold, after] = parseBbcode('[b][i]x[/b][/i]')
    expect(bold).toMatchObject({ type: 'tag', name: 'b', unclosed: false })
    expect(bold?.type === 'tag' && bold.children[0]).toMatchObject({ name: 'i', unclosed: true, end: 7 })
    expect(after).toMatchObject({ type: 'text', value: '[/i]' })
  })

  it('pairs nested tags of the same name', () => {
    const [outer] = parseBbcode('[hide=A][hide=B]x[/hide]y[/hide]')
    expect(outer).toMatchObject({ name: 'hide', attr: 'A', unclosed: false, end: 32 })
  })

  it('keeps code content unparsed and reads list lines', () => {
    expect(parseBbcode('[code][b]x[/code]')[0]).toMatchObject({ raw: '[b]x', children: [] })
    const [list] = parseBbcode('[*]one\n[*]two\nafter')
    expect(list).toMatchObject({ type: 'list', ordered: false, end: 14 })
    expect(list?.type === 'list' && list.items).toHaveLength(2)
  })
})

describe('lintBbcode', () => {
  it('accepts well-formed BBCode', () => {
    expect(lintBbcode(
      '[b]Album[/b] [size=4]x[/size] [color=#2E86C1]y[/color] [color=red]z[/color] [align=center]c[/align]\n' +
        '[url=https://example.com/a]link[/url] [img]https://example.com/cover.jpg[/img] [hide=Spectrals]s[/hide][hr]'
    )).toEqual([])
  })

  it('flags unclosed tags, worst for ones that swallow the rest', () => {
    expect(lintBbcode('[hide]rest')[0]?.message).toBe('[hide] is never closed, so it swallows everything after it.')
    expect(codes('[b][i]x[/b][/i]')).toEqual(['error:unclosed', 'warning:stray-close'])
  })

  it('flags values Gazelle refuses', () => {
    expect(codes('[size=11]x[/size]')).toEqual(['error:attribute'])
    expect(codes('[color=#abc]x[/color]')).toEqual(['error:attribute'])
    expect(codes('[align=justify]x[/align]')).toEqual(['error:attribute'])
    expect(codes('[img]https://example.com/cover[/img]')).toEqual(['error:image-url'])
    expect(codes('[hide=a [b] c]x[/hide]')).toEqual(['error:label', 'error:unclosed', 'warning:stray-close'])
    expect(codes('[mature]x[/mature]')).toEqual(['error:label'])
  })

  it('warns about things that will show as text', () => {
    expect(codes('Live [Bonus]')).toEqual(['warning:unknown-tag'])
    expect(codes('Remaster [2011 Edition]')).toEqual([])
    expect(codes('text [*] item')).toEqual(['warning:list-marker'])
    expect(codes('[url=ftp://x.org/a]a[/url]')).toEqual(['warning:link'])
    expect(codes('[torrent]https://x.org[/torrent]')).toEqual(['warning:lookup-id'])
  })

  it('warns once when tags nest too deep', () => {
    const deep = '[b]'.repeat(9) + 'x' + '[/b]'.repeat(9)
    expect(codes(deep)).toEqual(['warning:nesting'])
  })
})

describe('renderBbcode', () => {
  it('renders the HTML shapes the preview styles expect', () => {
    expect(renderBbcode('[b]a[/b]\n[size=3]b[/size]')).toBe('<strong>a</strong><br><span class="size3">b</span>')
    expect(renderBbcode('[hide=Spectrals]x[/hide]')).toBe('<details><summary>Spectrals</summary><blockquote>x</blockquote></details>')
    expect(renderBbcode('[#]one\n[#]two')).toBe('<ol class="postlist"><li>one</li><li>two</li></ol>')
  })

  it('prints a tag with a bad value as text but keeps its content', () => {
    expect(renderBbcode('[size=11][b]x[/b][/size]')).toBe('[size=11]<strong>x</strong>[/size]')
  })

  it('escapes text and refuses unsafe links', () => {
    expect(renderBbcode('<script>alert(1)</script>')).toBe('&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(renderBbcode('[url=javascript:alert(1)]x[/url]')).toBe('x')
    expect(renderBbcode('[color=red" onclick="x]y[/color]')).not.toContain('onclick="')
  })

  it('links bare addresses without trailing punctuation', () => {
    expect(renderBbcode('See https://example.com/a.')).toBe(
      'See <a href="https://example.com/a" target="_blank" rel="noreferrer noopener">https://example.com/a</a>.'
    )
  })
})
