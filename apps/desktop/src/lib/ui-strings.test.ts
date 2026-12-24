import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * Every string the desktop and the phone render is a string literal, a
 * template or JSX text, in either app or in the core they share. The scan
 * skips comments and flags a dash anywhere else, since outside a comment a
 * dash can only be text.
 */
const REPO = join(import.meta.dir, '..', '..', '..', '..')
const ROOTS = [
  join(REPO, 'apps', 'desktop', 'src'),
  join(REPO, 'packages', 'core-ui', 'src'),
  join(REPO, 'apps', 'companion', 'src'),
]

const DASH = /[\u2013\u2014]/

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter(
      (entry) =>
        entry.isFile() &&
        /\.tsx?$/.test(entry.name) &&
        !entry.name.includes('.test.'),
    )
    .map((entry) => join(entry.parentPath, entry.name))
}

type Mode = 'code' | 'line' | 'block' | "'" | '"' | '`'

/** Line numbers of dashes that sit outside comments. */
// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: a lexer reads best as one loop over its modes
function dashLinesOutsideComments(text: string): number[] {
  const lines: number[] = []
  const templateDepths: number[] = []
  let mode: Mode = 'code'
  let depth = 0
  let line = 1
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    const next = text[i + 1]
    if (c === '\n') {
      line++
      if (mode === 'line') mode = 'code'
      continue
    }
    if (mode === 'line') continue
    if (mode === 'block') {
      if (c === '*' && next === '/') {
        mode = 'code'
        i++
      }
      continue
    }
    if (DASH.test(c)) {
      lines.push(line)
      continue
    }
    if (mode === "'" || mode === '"') {
      if (c === '\\') i++
      else if (c === mode) mode = 'code'
      continue
    }
    if (mode === '`') {
      if (c === '\\') i++
      else if (c === '`') mode = 'code'
      else if (c === '$' && next === '{') {
        templateDepths.push(depth)
        mode = 'code'
        i++
      }
      continue
    }
    if (c === '/' && next === '/') mode = 'line'
    else if (c === '/' && next === '*') mode = 'block'
    else if (c === "'" || c === '"' || c === '`') mode = c
    else if (c === '{') depth++
    else if (c === '}') {
      if (templateDepths.at(-1) === depth) {
        templateDepths.pop()
        mode = '`'
      } else depth--
    }
  }
  return lines
}

describe('UI strings', () => {
  test('the scan sees strings and JSX text, not comments', () => {
    const sample = [
      '// a comment \u2014 fine',
      '/* block \u2014 fine */',
      "const a = 'x \u2014 y'",
      // biome-ignore lint/suspicious/noTemplateCurlyInString: source text holding a template, on purpose
      'const b = `t ${n} \u2013 u`',
      '<p>text \u2014 here</p>',
    ].join('\n')
    expect(dashLinesOutsideComments(sample)).toEqual([3, 4, 5])
  })

  test('no rendered string carries an em or en dash', () => {
    const files = ROOTS.flatMap(sourceFiles)
    expect(files.length).toBeGreaterThan(200)
    const found = files.flatMap((file) =>
      dashLinesOutsideComments(readFileSync(file, 'utf8')).map(
        (line) => `${file}:${line}`,
      ),
    )
    expect(found).toEqual([])
  })
})
