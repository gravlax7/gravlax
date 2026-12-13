import { describe, expect, it } from 'vitest'
import { parseBbcode } from '../parse'
import { VALID_IMAGE_URL, VALID_URL, lintBbcode } from '../lint'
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
    expect(parseBbcode('[code][code]x[/code]')[0]).toMatchObject({ raw: '[code]x', unclosed: false })
    expect(parseBbcode('[plain][plain]x[/plain]')[0]).toMatchObject({ raw: '[plain]x', unclosed: false })
    const [list] = parseBbcode('[*]one\n[*]two\nafter')
    expect(list).toMatchObject({ type: 'list', ordered: false, end: 14 })
    expect(list?.type === 'list' && list.items).toHaveLength(2)
  })
})

describe('lintBbcode', () => {
  it('accepts well-formed BBCode', () => {
    expect(lintBbcode(
      '[b]Album[/b] [size=4]x[/size] [inlinesize=4]w[/inlinesize] [color=#2E86C1]y[/color] [color=red]z[/color] [align=center]c[/align]\n' +
        '[url=https://artist.digital/a]link[/url] [img]https://cdn.pictures/cover.jpg[/img] [hide=Spectrals]s[/hide][hr]'
    )).toEqual([])
  })

  it('flags unclosed tags, worst for ones that swallow the rest', () => {
    expect(lintBbcode('[hide]rest')[0]?.message).toBe('[hide] is never closed, so it swallows everything after it.')
    expect(codes('[b][i]x[/b][/i]')).toEqual(['error:unclosed', 'warning:stray-close'])
    expect(codes('[code][code]x[/code]')).toEqual([])
    expect(codes('[plain][plain]x[/plain]')).toEqual([])
  })

  it('flags values Gazelle refuses', () => {
    expect(codes('[size=11]x[/size]')).toEqual(['error:attribute'])
    expect(codes('[color=#abc]x[/color]')).toEqual(['error:attribute'])
    expect(codes('[align=justify]x[/align]')).toEqual(['error:attribute'])
    expect(codes('[code=bash]sox[/code]')).toEqual(['error:attribute'])
    expect(codes('[b=1]x[/b]')).toEqual(['error:attribute'])
    expect(codes('[hr=1]')).toEqual(['error:attribute'])
    expect(codes('[img]https://example.com/cover[/img]')).toEqual(['error:image-url'])
    expect(codes('[img]ftp://example.com/cover.jpg[/img]')).toEqual(['error:image-url'])
    expect(codes('[img]irc://example.com/cover.jpg[/img]')).toEqual(['error:image-url'])
    expect(codes('[img]https://example.com.png[/img]')).toEqual(['error:image-url'])
    expect(codes('[hide=a [b] c]x[/hide]')).toEqual(['error:label', 'error:unclosed', 'warning:stray-close'])
    expect(codes('[mature]x[/mature]')).toEqual(['error:label'])
  })

  it('checks long non-matching URLs in linear time', () => {
    const longImg = `https://example.com/${'a'.repeat(5000)}`
    const longUrl = `https://example.com/${'a'.repeat(5000)}é`
    const t0 = performance.now()
    expect(VALID_IMAGE_URL.test(longImg)).toBe(false)
    expect(VALID_URL.test(longUrl)).toBe(false)
    expect(performance.now() - t0).toBeLessThan(50)
  })

  it('warns about things that will show as text', () => {
    expect(codes('Live [Bonus]')).toEqual(['warning:unknown-tag'])
    expect(codes('Remaster [2011 Edition]')).toEqual([])
    expect(codes('text [*] item')).toEqual(['warning:list-marker'])
    expect(codes('[url=ftp://x.org/a]a[/url]')).toEqual(['warning:link'])
    expect(codes('[img]http://example.com/cover.jpg[/img]')).toEqual(['warning:image-url'])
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
    expect(renderBbcode('[size]hi[/size]')).toBe('[size]hi[/size]')
    expect(renderBbcode('[code=bash]sox[/code]')).toBe('[code=bash]sox[/code]')
    expect(renderBbcode('[b=1]x[/b]')).toBe('[b=1]x[/b]')
    expect(renderBbcode('[hr=1]')).toBe('[hr=1]')
    expect(renderBbcode('[tex]x')).toBe('<code>[tex]x</code>')
    expect(renderBbcode('[code][code]x[/code]')).toBe('<code><pre>[code]x</pre></code>')
    expect(renderBbcode('[plain][plain]x[/plain]')).toBe('[plain]x')
  })

  it('escapes text and refuses unsafe links', () => {
    expect(renderBbcode('<script>alert(1)</script>')).toBe('&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(renderBbcode('[url=javascript:alert(1)]x[/url]')).toBe('x')
    expect(renderBbcode('[color=red" onclick="x]y[/color]')).not.toContain('onclick="')
    expect(renderBbcode('[img]http://example.com/cover.jpg[/img]')).toBe('[img]http://example.com/cover.jpg[/img]')
  })

  it('links bare addresses without trailing punctuation and avoids nested links', () => {
    expect(renderBbcode('See https://example.com/a.')).toBe(
      'See <a href="https://example.com/a" target="_blank" rel="noreferrer noopener">https://example.com/a</a>.'
    )
    expect(renderBbcode('[url=https://a.com]see https://b.com[/url]')).toBe(
      '<a href="https://a.com" target="_blank" rel="noreferrer noopener">see https://b.com</a>'
    )
  })

  it('skips raw tags when finding closing tags and preserves unclosed invalid img tags', () => {
    expect(codes('[b][plain][/b][/plain]x[/b]')).toEqual([])
    expect(renderBbcode('[b][plain][/b][/plain]x[/b]')).toBe('<strong>[/b]x</strong>')
    expect(renderBbcode('[img]not-an-image')).toBe('[img]not-an-image')
  })
})
