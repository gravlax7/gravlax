import { lintBbcode } from '../bbcode/lint'
import {
  parseTemplate,
  renderTemplate,
  sourceRange,
  type TemplateContext,
  type TemplateFields
} from './templateRender'

export interface TemplateField {
  name: string
  description: string
  /** Only available inside `{% for track in tracks %}`. */
  track?: boolean
}

export interface TemplateProblem {
  severity: 'error' | 'warning'
  message: string
  /** Template range to point at; missing when the problem has no single place. */
  start?: number
  end?: number
}

export interface SampleCheck {
  id: string
  name: string
  text: string
  problems: TemplateProblem[]
}

export interface TemplateCheck {
  /** Template syntax problems, the same for every sample. */
  problems: TemplateProblem[]
  samples: SampleCheck[]
}

export function checkTemplateSamples<TSample extends { id: string; name: string }>(options: {
  template: string
  schema: TemplateFields
  samples: readonly TSample[]
  buildContext: (sample: TSample) => TemplateContext
  extraProblems?: (text: string, sample: TSample) => TemplateProblem[]
  formatText?: (text: string, sample: TSample) => string
}): TemplateCheck {
  const { nodes, errors } = parseTemplate(options.template, options.schema)
  return {
    problems: errors.map((e) => ({ severity: 'error', ...e })),
    samples: options.samples.map((sample) => {
      const rendered = renderTemplate(nodes, options.buildContext(sample))
      const text = rendered.text.trimEnd()
      const problems: TemplateProblem[] = [...(options.extraProblems?.(text, sample) ?? [])]

      for (const issue of lintBbcode(text)) {
        const segment = rendered.map.find((s) => s.end > issue.start)
        // Brackets inside titles and other data are the data's business.
        if ((issue.code === 'unknown-tag' || issue.code === 'stray-close') && segment && !segment.literal) continue
        const range = sourceRange(rendered.map, issue.start, issue.end)
        problems.push({ severity: issue.severity, message: issue.message, ...range })
      }

      for (const empty of rendered.emptyFields) {
        // An unknown field is always empty; its own error says enough.
        if (errors.some((e) => e.start === empty.start)) continue
        const field = empty.path.split('.').pop()!
        problems.push({
          severity: 'warning',
          message: `{{ ${empty.path} }} is empty here. Wrap it in {% if ${field} %} … {% endif %}.`,
          start: empty.start,
          end: empty.end
        })
      }

      const output = options.formatText ? options.formatText(text, sample) : text
      return { id: sample.id, name: sample.name, text: output, problems: dedupe(problems) }
    })
  }
}

/** Blocking problems across the built-in samples, for config validation. */
export function blockingTemplateErrors(check: TemplateCheck): string[] {
  const messages = [
    ...check.problems.map((p) => p.message),
    ...check.samples.flatMap((s) =>
      s.problems.filter((p) => p.severity === 'error').map((p) => p.message)
    )
  ]
  return [...new Set(messages)]
}

function dedupe(problems: TemplateProblem[]): TemplateProblem[] {
  const seen = new Set<string>()
  return problems.filter((p) => {
    const key = `${p.message}@${p.start ?? ''}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

const TEMPLATE_SYNTAX_PROMPT = `## Template syntax
- Print a field: {{ field }} (dotted loop syntax like {{ track.title }} also works).
- Conditions (truthiness only): {% if field %}…{% endif %}, {% if a and b %}…{% endif %}, {% if field %}…{% else %}…{% endif %}.
- Track loop: {% for track in tracks %}…{% endfor %}.
- A line holding only a {% … %} tag leaves no blank line in the output.
- Not supported (do NOT use): filters (|), ==, !=, or, not, elif, set, macros, or comments.`

const BBCODE_RULES_PROMPT = `## Gazelle BBCode rules
- Supported tags: [b], [i], [u], [s], [important], [size=1..10], [inlinesize=1..10], [color=name|#rrggbb], [align=left|center|right], [pad], [box], [headline], [hr], [url=https://…], [img=https://…], [quote], [hide=Label], [spoiler=Label], [mature=Label], [code], [pre], [plain], [artist], [user], [rule], plus [*] / [#] at line start.
- Close every opening tag (except [hr], [img=…], [*] and [#]); an unclosed [hide], [spoiler], [quote], or [code] swallows everything after it.
- Keep tag nesting at most 8 deep. Labels in [hide=…] cannot hold brackets, quotes, or line breaks.`

function formatFieldList(fields: readonly TemplateField[], track: boolean): string {
  return fields
    .filter((f) => Boolean(f.track) === track)
    .map((f) => `- ${f.name}: ${f.description}`)
    .join('\n')
}

/** Self-contained prompt so another AI can edit a template with Gravlax's exact rules. */
export function buildTemplateAiPrompt(options: {
  intro: string
  fieldsHeading: string
  trackHeading: string
  fields: readonly TemplateField[]
  bbcodeNotes?: readonly string[]
  validationRules: readonly string[]
  currentTemplate: string
}): string {
  const primary = formatFieldList(options.fields, false)
  const track = formatFieldList(options.fields, true)
  const bbcodeNotes = options.bbcodeNotes?.length ? `\n${options.bbcodeNotes.join('\n')}` : ''
  const rules = options.validationRules.join('\n')
  const current = options.currentTemplate.trimEnd() || '(empty)'

  return `${options.intro}

${TEMPLATE_SYNTAX_PROMPT}

## ${options.fieldsHeading}
${primary}

## ${options.trackHeading}
${track}

${BBCODE_RULES_PROMPT}${bbcodeNotes}

## Validation rules
${rules}

## Current template
\`\`\`
${current}
\`\`\`

Reply with only the updated template inside a plain code block.

What I want to change: `
}
