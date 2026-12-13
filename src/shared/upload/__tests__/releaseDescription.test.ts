import { describe, expect, it } from 'vitest'
import {
  DEFAULT_RELEASE_TEMPLATE,
  DEFAULT_TRANSCODE_TEMPLATE,
  RELEASE_DESCRIPTION_SAMPLES,
  RELEASE_TEMPLATE_FIELDS,
  SOURCE_TORRENT_PLACEHOLDER,
  TRANSCODE_DESCRIPTION_SAMPLES,
  TRANSCODE_TEMPLATE_FIELDS,
  buildReleaseDescriptionContext,
  buildReleaseTemplateAiPrompt,
  buildTranscodeDescriptionContext,
  buildTranscodeTemplateAiPrompt,
  checkReleaseTemplate,
  checkTranscodeTemplate,
  releaseTemplateErrors,
  renderReleaseDescription,
  renderTranscodeDescription,
  transcodeTemplateErrors
} from '../releaseDescription'
import { SPECTRAL_PLACEHOLDER_BODY } from '../spectralDescription'

describe('renderReleaseDescription', () => {
  it('renders the default release template across sample variants', () => {
    const web16 = renderReleaseDescription(
      DEFAULT_RELEASE_TEMPLATE,
      RELEASE_DESCRIPTION_SAMPLES.find((s) => s.id === 'web-16')!.input
    )
    expect(web16).toContain(SPECTRAL_PLACEHOLDER_BODY)
    expect(web16).toContain('[b]16 bit [color=#2E86C1]44.1[/color] kHz[/b]')
    expect(web16).toContain('[b]More info:[/b] [url=https://marlovenn.bandcamp.com/album/quiet-harbour]Bandcamp[/url]')
    expect(web16).toContain('[b]More info:[/b] [url=https://musicbrainz.org/release/00000000-0000-0000-0000-000000000000]MusicBrainz[/url]')
    expect(web16).toContain('[hr]Uploaded with [b]gravlax[/b] v0.7.3')

    const mixed = renderReleaseDescription(
      DEFAULT_RELEASE_TEMPLATE,
      RELEASE_DESCRIPTION_SAMPLES.find((s) => s.id === 'mixed-24')!.input
    )
    expect(mixed).toContain('[b]Mixed audio properties[/b]')
    expect(mixed).toContain('Paper Walls (feat. [artist]Theo Marsh[/artist]) [i](3:21)[/i] [16 bit / 44.1 kHz]')
    expect(mixed).toContain('Neon Rain [Dub] [i](6:41)[/i] [24 bit / 96.0 kHz]\n\n[b]More info:[/b]')

    const lossy = renderReleaseDescription(
      DEFAULT_RELEASE_TEMPLATE,
      RELEASE_DESCRIPTION_SAMPLES.find((s) => s.id === 'lossy-web')!.input
    )
    expect(lossy).toContain('[u]Lossy Notes:[/u]\nReported as lossy WEB.')
  })

  it('exposes edition metadata, per-track audio properties, and disc headings', () => {
    const input = RELEASE_DESCRIPTION_SAMPLES.find((s) => s.id === 'mixed-24')!.input
    const ctx = buildReleaseDescriptionContext(input)
    expect(ctx).toMatchObject({
      year: '2023',
      edition_title: 'Deluxe Edition',
      label: 'Greyline',
      catalog: 'GL-09',
      comment: 'Includes bonus dub mix',
      mixed_audio: 'yes',
      bit_depth: '',
      sample_rate: ''
    })

    const custom = renderReleaseDescription(
      '{{ spectrals }}\n{% if edition_title %}{{ edition_title }}{% endif %} ({{ label }} / {{ catalog }})\n' +
        '{% for track in tracks %}{{ number }}. {{ title }} [{{ bit_depth }}/{{ sample_rate }}]\n{% endfor %}',
      input
    )
    expect(custom).toContain('Deluxe Edition (Greyline / GL-09)')
    expect(custom).toContain('01. Paper Walls (feat. [artist]Theo Marsh[/artist]) [16/44.1]')
    expect(custom).toContain('02. Neon Rain [Dub] [24/96.0]')

    const sparse = RELEASE_DESCRIPTION_SAMPLES.find((s) => s.id === 'cd-bare')!.input
    const multiDisc = renderReleaseDescription(
      '{% for track in tracks %}{% if disc_start %}Disc {{ disc }}: {% endif %}{{ number }}. {{ title }}\n{% endfor %}',
      sparse,
      { includeFooter: false }
    )
    expect(multiDisc).toBe('Disc 1: 01. Opening\nDisc 2: 01. Closing')
  })

  it('appends the gravlax footer unless disabled or already present', () => {
    const input = RELEASE_DESCRIPTION_SAMPLES.find((s) => s.id === 'web-16')!.input
    expect(renderReleaseDescription('{{ spectrals }}', input)).toBe(
      `${SPECTRAL_PLACEHOLDER_BODY}\n[hr]Uploaded with [b]gravlax[/b] v0.7.3`
    )
    expect(renderReleaseDescription('{{ spectrals }}', input, { includeFooter: false })).toBe(
      SPECTRAL_PLACEHOLDER_BODY
    )
    expect(
      renderReleaseDescription('{{ spectrals }}\nMade with Gravlax {{ version }}', input)
    ).toBe(`${SPECTRAL_PLACEHOLDER_BODY}\nMade with Gravlax 0.7.3`)
  })
})

describe('checkReleaseTemplate', () => {
  it('finds no problems with the default release template on any sample', () => {
    const check = checkReleaseTemplate(DEFAULT_RELEASE_TEMPLATE, RELEASE_DESCRIPTION_SAMPLES)
    expect(check.problems).toEqual([])
    for (const sample of check.samples) expect(sample.problems).toEqual([])
    expect(releaseTemplateErrors(DEFAULT_RELEASE_TEMPLATE)).toEqual([])
  })

  it('warns when {{ spectrals }} is omitted without blocking save', () => {
    const template = '{{ audio_details }}\n[hr]v{{ version }}'
    const check = checkReleaseTemplate(template, RELEASE_DESCRIPTION_SAMPLES)
    expect(check.samples[0]!.problems).toContainEqual({
      severity: 'warning',
      message: '{{ spectrals }} is missing, so hosted spectrals will not be inserted at submit.'
    })
    expect(releaseTemplateErrors(template)).toEqual([])
  })

  it('flags unguarded optional fields, loop scope violations, and unclosed BBCode', () => {
    const unguarded = '{{ spectrals }}\n{{ edition_title }}\n[hr]v{{ version }}'
    const start = unguarded.indexOf('{{ edition_title }}')
    const bare = checkReleaseTemplate(unguarded, RELEASE_DESCRIPTION_SAMPLES).samples.find(
      (s) => s.id === 'cd-bare'
    )!
    expect(bare.problems).toContainEqual({
      severity: 'warning',
      message: '{{ edition_title }} is empty here. Wrap it in {% if edition_title %} … {% endif %}.',
      start,
      end: start + '{{ edition_title }}'.length
    })

    const badScope = checkReleaseTemplate('{{ bit_depth }} {{ sample_rate }} {{ spectrals }}', RELEASE_DESCRIPTION_SAMPLES)
    expect(badScope.problems).toEqual([])

    const outsideLoop = checkReleaseTemplate('{{ disc_start }}', RELEASE_DESCRIPTION_SAMPLES)
    expect(outsideLoop.problems.map((p) => p.message)).toEqual([
      '"disc_start" only exists inside a {% for %} loop.'
    ])

    const unclosed = '[b]{{ spectrals }}'
    expect(releaseTemplateErrors(unclosed)).toContain('[b] is never closed with [/b].')
  })
})

describe('renderTranscodeDescription & checkTranscodeTemplate', () => {
  it('renders MP3 and FLAC conversion samples cleanly', () => {
    const check = checkTranscodeTemplate(DEFAULT_TRANSCODE_TEMPLATE, TRANSCODE_DESCRIPTION_SAMPLES)
    expect(check.problems).toEqual([])
    for (const sample of check.samples) expect(sample.problems).toEqual([])
    expect(transcodeTemplateErrors(DEFAULT_TRANSCODE_TEMPLATE)).toEqual([])

    const v0 = check.samples.find((s) => s.id === 'mp3-v0')!.text
    expect(v0).toContain(`[b]Source:[/b] ${SOURCE_TORRENT_PLACEHOLDER}`)
    expect(v0).not.toContain('kHz')

    const flac = check.samples.find((s) => s.id === 'flac-16-48')!.text
    expect(flac).toContain('[b]16 bit [color=#2E86C1]48.0[/color] kHz[/b]')
    expect(flac).toContain(`[b]Source:[/b] ${SOURCE_TORRENT_PLACEHOLDER}`)

    const mixed = check.samples.find((s) => s.id === 'flac-16-mixed')!.text
    expect(mixed).toContain('[b]Mixed audio properties[/b]')
    expect(mixed).toContain(`Neon Rain [Dub] [i](6:41)[/i] [16 bit / 48.0 kHz]\n\n[b]Source:[/b] ${SOURCE_TORRENT_PLACEHOLDER}`)
  })

  it('exposes encoding, bitrate, and FLAC track details in custom templates', () => {
    const mp3Ctx = buildTranscodeDescriptionContext(
      TRANSCODE_DESCRIPTION_SAMPLES.find((s) => s.id === 'mp3-v0')!.input
    )
    expect(mp3Ctx).toMatchObject({
      format: 'MP3',
      encoding: 'V0 (VBR)',
      bitrate: 'V0',
      bit_depth: '',
      sample_rate: '',
      tracks: []
    })

    const rendered = renderTranscodeDescription(
      '{{ format }} ({{ encoding }}){% if bitrate %} {{ bitrate }}{% endif %} | {{ source_torrent }}',
      TRANSCODE_DESCRIPTION_SAMPLES.find((s) => s.id === 'flac-16-48')!.input,
      { includeFooter: false }
    )
    expect(rendered).toBe(`FLAC (Lossless) | ${SOURCE_TORRENT_PLACEHOLDER}`)
  })

  it('warns when {{ source_torrent }} is omitted and blocks syntax or BBCode errors', () => {
    const template = '{{ transcode_process }}\n[hr]v{{ version }}'
    const check = checkTranscodeTemplate(template, TRANSCODE_DESCRIPTION_SAMPLES)
    expect(check.samples[0]!.problems).toContainEqual({
      severity: 'warning',
      message: '{{ source_torrent }} is missing, so the source FLAC torrent URL will not be inserted at submit.'
    })
    expect(transcodeTemplateErrors(template)).toEqual([])
    expect(transcodeTemplateErrors('{{ source_torrent }}{% if format %}')).toContain(
      '{% if %} is never closed with {% endif %}.'
    )
  })
})

describe('AI prompt builders', () => {
  it('lists every release template field and submit-time spectrals rule', () => {
    const prompt = buildReleaseTemplateAiPrompt('{{ spectrals }}\n')
    for (const field of RELEASE_TEMPLATE_FIELDS) {
      expect(prompt).toContain(`- ${field.name}: `)
    }
    expect(prompt).toContain('{{ spectrals }}')
    expect(prompt).not.toContain('{{ source_torrent }}')
    expect(prompt).toMatch(/What I want to change:\s*$/)
  })

  it('lists every transcode template field and submit-time source_torrent rule', () => {
    const prompt = buildTranscodeTemplateAiPrompt('   ')
    for (const field of TRANSCODE_TEMPLATE_FIELDS) {
      expect(prompt).toContain(`- ${field.name}: `)
    }
    expect(prompt).toContain('{{ source_torrent }}')
    expect(prompt).not.toContain('{{ spectrals }}')
    expect(prompt).toContain('```\n(empty)\n```')
    expect(prompt).toMatch(/What I want to change:\s*$/)
  })
})
