import { describe, expect, it } from 'vitest'
import { parseTemplate, renderTemplate, sourceRange, type TemplateFields } from '../templateRender'

const render = (src: string, ctx: Record<string, unknown>): string => renderTemplate(parseTemplate(src).nodes, ctx).text
const errors = (src: string, fields?: TemplateFields): string[] => parseTemplate(src, fields).errors.map((e) => e.message)
const FIELDS: TemplateFields = { names: ['album', 'year', 'label'], lists: { tracks: ['title', 'duration'] } }

describe('renderTemplate', () => {
  it('interpolates variables', () => {
    expect(render('Hello {{ name }}!', { name: 'World' })).toBe('Hello World!')
  })

  it('renders if blocks by truthiness', () => {
    expect(render('{% if year %}{{ year }}{% endif %}', { year: 2020 })).toBe('2020')
    expect(render('{% if year %}{{ year }}{% endif %}', { year: '' })).toBe('')
    expect(render('{% if year %}{{ year }}{% endif %}', {})).toBe('')
  })

  it('supports nested if blocks', () => {
    const tpl =
      '{% if label %}Label: {{ label }}{% if catalog %} / {{ catalog }}{% endif %}\n{% endif %}'
    expect(render(tpl, { label: 'Warp', catalog: 'WAP1' })).toBe('Label: Warp / WAP1\n')
    expect(render(tpl, { label: 'Warp' })).toBe('Label: Warp\n')
    expect(render(tpl, { catalog: 'WAP1' })).toBe('')
  })

  it('merges for-loop item keys into scope', () => {
    const tpl =
      '{% for track in tracks %}[b]{{ number }}.[/b] {{ title }}\n{% endfor %}'
    expect(
      render(tpl, {
        tracks: [
          { number: '01', title: 'Intro' },
          { number: '02', title: 'Outro' }
        ]
      })
    ).toBe('[b]01.[/b] Intro\n[b]02.[/b] Outro\n')
  })

  it('renders peachfuzz-style content', () => {
    const tpl =
      '[b]{{ artist_bbcode }} - {{ album }}[/b]{% if year %}\n{{ year }}{% endif %}\n\n{% for track in tracks %}[b]{{ number }}.[/b] {{ title }}{% if duration %} [i]({{ duration }})[/i]{% endif %}\n{% endfor %}\n\nMore info: [url={{ source_url }}]{{ source }}[/url]'
    const out = render(tpl, {
      artist_bbcode: '[artist]Alice[/artist]',
      album: 'Demo',
      year: '2024',
      tracks: [
        { number: '01', title: 'One', duration: '1:30' },
        { number: '02', title: 'Two (feat. [artist]Bob[/artist])', duration: '0:45' }
      ],
      source_url: 'https://example.com/x',
      source: 'Example'
    })
    expect(out).toContain('[b][artist]Alice[/artist] - Demo[/b]')
    expect(out).toContain('\n2024\n')
    expect(out).toContain('[b]01.[/b] One [i](1:30)[/i]')
    expect(out).toContain('[b]02.[/b] Two (feat. [artist]Bob[/artist]) [i](0:45)[/i]')
    expect(out).toContain('[url=https://example.com/x]Example[/url]')
  })

  it('leaves out lines that hold only a block tag', () => {
    const tpl = 'A\n{% if year %}\n  {{ year }}\n  {% endif %}\nB {% if year %}x{% endif %}\nC'
    expect(render(tpl, { year: '2024' })).toBe('A\n  2024\nB x\nC')
    expect(render(tpl, {})).toBe('A\nB \nC')
    expect(render('{% endfor %}{% if a %}\nx{% endif %}', { a: true })).toBe('\nx')
    expect(render('A\r\n{% if x %}\r\nB\r\n{% endif %}\r\nC', { x: '1' })).toBe('A\r\nB\r\nC')
  })

  it('renders the else branch', () => {
    const tpl = '{% if label %}{{ label }}{% else %}Self-released{% endif %}'
    expect(render(tpl, { label: 'Warp' })).toBe('Warp')
    expect(render(tpl, {})).toBe('Self-released')
  })

  it('supports "and" in if conditions', () => {
    const tpl = '{% if a and b %}both{% else %}missing{% endif %}'
    expect(render(tpl, { a: '1', b: '2' })).toBe('both')
    expect(render(tpl, { a: '1', b: '' })).toBe('missing')
    expect(render(tpl, { a: '', b: '2' })).toBe('missing')
  })
})

describe('parseTemplate', () => {
  it('reports unclosed and stray tags with their place', () => {
    const src = 'a\n{% if year %}{{ year }}\n{% endfor %}'
    const { errors: found } = parseTemplate(src)
    expect(found.map((e) => e.message)).toEqual([
      '{% if %} is never closed with {% endif %}.',
      '{% endfor %} has no matching {% for %}.'
    ])
    expect(found[0]!.start).toBe(src.indexOf('{% if'))
    expect(errors('{{ album')).toEqual(['{{ is never closed.'])
    expect(errors('{% if a %}{% else %}{% else %}{% endif %}')).toEqual([
      '{% else %} must sit inside an {% if %} block, once.'
    ])
    expect(errors('{% include x %}')).toEqual([
      'Unknown tag "{% include x %}". Use if, else, endif, for or endfor.'
    ])
  })

  it('suggests a close field name', () => {
    expect(errors('{{ albm }}', FIELDS)).toEqual(['Unknown field "albm". Did you mean "album"?'])
    expect(errors('{{ nonsense }}', FIELDS)).toEqual(['Unknown field "nonsense".'])
  })

  it('only allows track fields inside their loop', () => {
    expect(errors('{{ title }}', FIELDS)).toEqual(['"title" only exists inside a {% for %} loop.'])
    expect(errors('{% for t in tracks %}{{ title }}{{ t.duration }}{% endfor %}', FIELDS)).toEqual([])
    expect(errors('{% for t in tracks %}{{ t.titel }}{% endfor %}', FIELDS)).toEqual([
      'Unknown field "t.titel". Did you mean "t.title"?'
    ])
    expect(errors('{% for t in songs %}{% endfor %}', FIELDS)).toEqual(['Unknown field "songs".'])
  })

  it('rejects dotted scalar paths, deep paths, and printing bare loop items or lists', () => {
    const schema: TemplateFields = { names: ['album', 'tracks'], lists: { tracks: ['title', 'duration'] } }
    expect(errors('{{ album.foo }}', schema)).toEqual(['Unknown field "album.foo".'])
    expect(errors('{% for t in tracks %}{{ t.title.bar }}{% endfor %}', schema)).toEqual([
      'Unknown field "t.title.bar".'
    ])
    expect(errors('{% for t in tracks %}{{ t }}{% endfor %}', schema)).toEqual([
      '"t" is a loop item. Print one of its fields, like {{ t.title }}.'
    ])
    expect(errors('{{ tracks }}', schema)).toEqual([
      '"tracks" is a list. Loop over it with {% for item in tracks %} … {% endfor %}.'
    ])
    expect(errors('{% if tracks %}{% for t in tracks %}{{ t.title }}{% endfor %}{% endif %}', schema)).toEqual([])
  })

  it('validates every operand in an "and" condition', () => {
    expect(errors('{% if year and lable %}{% endif %}', FIELDS)).toEqual([
      'Unknown field "lable". Did you mean "label"?'
    ])
    expect(errors('{% if year and title %}{% endif %}', FIELDS)).toEqual([
      '"title" only exists inside a {% for %} loop.'
    ])
    expect(errors('{% for t in tracks %}{% if year and t.duration %}{% endif %}{% endfor %}', FIELDS)).toEqual([])
    expect(errors('{% if and %}', FIELDS)).toEqual([
      '"{% if and %}" is malformed. Use {% if field %} or {% for item in list %}.'
    ])
    expect(errors('{% if year and %}', FIELDS)).toEqual([
      '"{% if year and %}" is malformed. Use {% if field %} or {% for item in list %}.'
    ])
  })
})

describe('renderTemplate', () => {
  it('maps output back to the template', () => {
    const src = 'Album: {{ album }}!'
    const { text, map } = renderTemplate(parseTemplate(src).nodes, { album: 'Demo' })
    expect(text).toBe('Album: Demo!')
    expect(sourceRange(map, 1, 3)).toEqual({ start: 1, end: 3 })
    expect(sourceRange(map, 8, 10)).toEqual({ start: 7, end: 18 })
  })

  it('lists fields that rendered empty without an if around them', () => {
    const src = '{{ album }}{% if year %}{{ year }}{% endif %}{{ label }}{% for t in tracks %}{{ duration }}{% endfor %}'
    const { emptyFields } = renderTemplate(parseTemplate(src).nodes, {
      album: 'Demo',
      tracks: [{ duration: '' }, { duration: '' }]
    })
    expect(emptyFields.map((f) => f.path)).toEqual(['label', 'duration'])
  })

  it('guards every condition operand in the then branch, not else', () => {
    const src = '{% if label and year %}{{ label }}{{ year }}{% else %}{{ year }}{% endif %}'
    expect(renderTemplate(parseTemplate(src).nodes, { label: 'Warp', year: '2024' }).emptyFields).toEqual([])
    expect(
      renderTemplate(parseTemplate(src).nodes, { label: 'Warp', year: '' }).emptyFields.map((f) => f.path)
    ).toEqual(['year'])
  })

  it('ignores prototype properties when resolving fields', () => {
    expect(render('{{ constructor }}|{{ toString }}', { album: 'Demo' })).toBe('|')
    expect(render('{% for t in tracks %}{{ t.constructor }}{% endfor %}', { tracks: [{ title: 'A' }] })).toBe('')
    expect(parseTemplate('{% for x in toString %}{{ x.a }}{% endfor %}', FIELDS).errors.length).toBeGreaterThan(0)
  })
})
