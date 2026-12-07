import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  THEME_BACKGROUNDS,
  THEME_PREFERENCES,
  isLightTheme,
  type ResolvedTheme
} from '@shared/theme'

const RENDERER_SRC = resolve(process.cwd(), 'src/renderer/src')
const THEME_DIR = join(RENDERER_SRC, 'theme')

function walk(dir: string): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) out.push(...walk(full))
    else out.push(full)
  }
  return out
}

function rel(file: string): string {
  return relative(RENDERER_SRC, file).replace(/\\/g, '/')
}

function extractThemeBlocks(css: string): Map<ResolvedTheme, string> {
  const blocks = new Map<ResolvedTheme, string>()
  const rx = /^(:root|\[data-theme='([a-z0-9-]+)'\])\s*\{([\s\S]*?)^\}/gm
  let match: RegExpExecArray | null
  while ((match = rx.exec(css)) !== null) {
    const theme = (match[2] ?? 'dark') as ResolvedTheme
    blocks.set(theme, match[3] ?? '')
  }
  return blocks
}

function stripAllowedLiterals(text: string): string {
  return text
    .replace(/data:image\/[^'"`\s)]+/g, '')
    .replace(/\[color=#[0-9a-fA-F]{3,8}\]/g, '[color=...]')
}

function stripReducedMotionBlocks(css: string): string {
  return css.replace(/@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{[\s\S]*?\n\s*\}\s*\}/g, '')
}

const allFiles = walk(RENDERER_SRC)
const cssFiles = allFiles.filter((f) => f.endsWith('.css')).sort()
const sourceCodeFiles = allFiles
  .filter((f) => /\.(css|ts|tsx)$/.test(f) && !rel(f).includes('__tests__/'))
  .sort()
const tsxFiles = allFiles
  .filter((f) => f.endsWith('.tsx') && !rel(f).includes('__tests__/'))
  .sort()

describe('renderer styling architecture', () => {
  it('keeps CSS files strictly to theme/tokens.css, theme/styles.css, and theme/bbcode.css', () => {
    expect(cssFiles.map(rel)).toEqual([
      'theme/bbcode.css',
      'theme/styles.css',
      'theme/tokens.css'
    ])
  })

  it('defines matching tokens, color-scheme, and backgrounds across all themes', () => {
    const tokensCss = readFileSync(join(THEME_DIR, 'tokens.css'), 'utf8')
    const blocks = extractThemeBlocks(tokensCss)
    const expectedThemes = THEME_PREFERENCES.filter(
      (t): t is ResolvedTheme => t !== 'system'
    )

    expect([...blocks.keys()].sort()).toEqual([...expectedThemes].sort())

    const darkVars = [...blocks.get('dark')!.matchAll(/^\s*(--[a-z0-9-]+)\s*:/gm)].map(
      (m) => m[1]
    )
    expect(darkVars.length).toBeGreaterThan(20)

    for (const theme of expectedThemes) {
      const body = blocks.get(theme)!
      const vars = [...body.matchAll(/^\s*(--[a-z0-9-]+)\s*:/gm)].map((m) => m[1])
      expect(vars, `theme ${theme} token set`).toEqual(darkVars)

      const schemeMatch = body.match(/color-scheme:\s*(dark|light)\s*;/)
      expect(schemeMatch?.[1], `theme ${theme} color-scheme`).toBe(
        isLightTheme(theme) ? 'light' : 'dark'
      )

      const bgMatch = body.match(/--bg-base:\s*(#[0-9a-fA-F]{6})\s*;/)
      expect(bgMatch?.[1]?.toLowerCase(), `theme ${theme} --bg-base`).toBe(
        THEME_BACKGROUNDS[theme].toLowerCase()
      )
    }
  })

  it('only references defined CSS custom properties across renderer sources', () => {
    const declared = new Set<string>()
    for (const file of cssFiles) {
      const content = readFileSync(file, 'utf8')
      for (const m of content.matchAll(/^\s*(--[a-z0-9-]+)\s*:/gm)) {
        declared.add(m[1]!)
      }
    }

    const undefinedRefs: string[] = []
    for (const file of sourceCodeFiles) {
      const content = readFileSync(file, 'utf8')
      for (const m of content.matchAll(/var\(\s*(--[a-z0-9-]+)/g)) {
        const name = m[1]!
        if (!declared.has(name)) {
          undefinedRefs.push(`${rel(file)}: ${name}`)
        }
      }
    }

    expect(undefinedRefs).toEqual([])
  })

  it('forbids !important outside prefers-reduced-motion', () => {
    const violations: string[] = []
    for (const file of cssFiles) {
      const cleaned = stripReducedMotionBlocks(readFileSync(file, 'utf8'))
      if (cleaned.includes('!important')) {
        violations.push(rel(file))
      }
    }
    expect(violations).toEqual([])
  })

  it('forbids hardcoded colors and arbitrary color brackets outside tokens.css', () => {
    const violations: string[] = []
    const colorPatterns = [
      /#[0-9a-fA-F]{3,8}\b/,
      /\brgba?\(/,
      /\bhsla?\(/,
      /\[#[0-9a-fA-F]/,
      /\[rgba?\(/,
      /\[hsla?\(/
    ]

    const checkedFiles = sourceCodeFiles.filter((f) => rel(f) !== 'theme/tokens.css')

    for (const file of checkedFiles) {
      const content = stripAllowedLiterals(readFileSync(file, 'utf8'))
      const lines = content.split('\n')
      lines.forEach((line, idx) => {
        for (const rx of colorPatterns) {
          if (rx.test(line)) {
            violations.push(`${rel(file)}:${idx + 1}: ${line.trim()}`)
          }
        }
      })
    }

    expect(violations).toEqual([])
  })

  it('forbids static inline style attributes in TSX outside runtime progress width', () => {
    const violations: string[] = []

    for (const file of tsxFiles) {
      const content = readFileSync(file, 'utf8')
      const matches = [...content.matchAll(/\bstyle=\{\{?/g)]
      if (rel(file) === 'ui/ProgressBar.tsx') {
        expect(matches.length).toBe(1)
        expect(content).toContain('style={{ width: `${pct()}%` }}')
        continue
      }
      if (matches.length > 0) {
        violations.push(`${rel(file)} (${matches.length})`)
      }
    }

    expect(violations).toEqual([])
  })
})
