import { describe, expect, test } from 'bun:test'
import { COLOR_ROLES } from './tokens.colors'
import {
  colorDeclarations,
  renderCompanionTokenCss,
  renderDesktopTokenCss,
  renderWebsiteTokenCss,
} from './tokens.css'

function variablesIn(css: string): string[] {
  return [...css.matchAll(/(--[a-z0-9-]+):/g)].map((m) => m[1] as string)
}

/** The body of the first block whose header contains `marker`. */
function blockAfter(css: string, marker: string): string {
  const start = css.indexOf('{', css.indexOf(marker))
  return css.slice(start + 1, css.indexOf('}', start))
}

describe('generated token css', () => {
  test('every role and literal status is declared in both themes', () => {
    for (const theme of ['light', 'dark'] as const) {
      const names = colorDeclarations(theme).map(([name]) => name)
      expect(names).toContain('--surface-0')
      expect(names).toContain('--window-border')
      expect(names).toContain('--status-running-text')
      expect(names).toContain('--status-idle')
      expect(names).toHaveLength(Object.keys(COLOR_ROLES[theme]).length + 7)
    }
  })

  test('aliased statuses are left to each app', () => {
    const names = colorDeclarations('light').map(([name]) => name)
    expect(names).not.toContain('--status-done')
    expect(names).not.toContain('--status-warning-text')
  })

  test('the companion variants declare the same names, as uniwind requires', () => {
    const css = renderCompanionTokenCss()
    expect(variablesIn(blockAfter(css, '@variant light'))).toEqual(
      variablesIn(blockAfter(css, '@variant dark')),
    )
  })

  test('the desktop fallback is the whole dark set', () => {
    const css = renderDesktopTokenCss()
    expect(
      blockAfter(css, ':root:not([data-theme])').replace(/\s+/g, ' '),
    ).toBe(blockAfter(css, ':root[data-theme="dark"]').replace(/\s+/g, ' '))
    expect(variablesIn(blockAfter(css, ':root[data-theme="dark"]'))).toEqual(
      variablesIn(blockAfter(css, ':root {')),
    )
  })

  test('the website gets the desktop themes plus the shared geometry', () => {
    const css = renderWebsiteTokenCss()
    expect(css.startsWith(renderDesktopTokenCss())).toBe(true)
    const geometry = variablesIn(css.slice(renderDesktopTokenCss().length))
    expect(geometry).toContain('--radius-lg')
    expect(geometry).toContain('--text-body')
    expect(geometry).toContain('--text-mono-label--line-height')
    expect(geometry).toContain('--motion-easing')
  })

  test('only sRGB reaches either app', () => {
    expect(renderDesktopTokenCss()).not.toContain('oklch')
    expect(renderCompanionTokenCss()).not.toContain('oklch')
  })
})
