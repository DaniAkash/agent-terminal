import { describe, expect, test } from 'bun:test'
import { COLOR_ROLES } from './tokens.colors'
import { contrastRatio } from './tokens.contrast'
import { STATUS } from './tokens.status'
import type { Theme } from './tokens.types'

const THEMES: Theme[] = ['light', 'dark']
const TEXT = 4.5
const GRAPHIC = 3

/** [label, foreground, background, base the background sits on, target] */
type Pair = [string, string, string, string, number]

function pairs(theme: Theme): Pair[] {
  const c = COLOR_ROLES[theme]
  const s = STATUS[theme]
  const onSurfaces = (label: string, fg: string, target: number): Pair[] => [
    [`${label} on surface-0`, fg, c.surface0, c.surface0, target],
    [`${label} on surface-1`, fg, c.surface1, c.surface0, target],
    [`${label} on surface-raised`, fg, c.surfaceRaised, c.surface0, target],
    [`${label} on selected`, fg, c.selected, c.surface0, target],
  ]
  return [
    ...onSurfaces('fg-1', c.fg1, TEXT),
    ...onSurfaces('fg-2', c.fg2, TEXT),
    ...onSurfaces('fg-3', c.fg3, TEXT),
    ['primary text on surface-0', c.primary, c.surface0, c.surface0, TEXT],
    ['primary text on surface-1', c.primary, c.surface1, c.surface0, TEXT],
    [
      'primary-foreground on primary',
      c.primaryForeground,
      c.primary,
      c.surface0,
      TEXT,
    ],
    ['filled destructive label', c.surface0, c.destructive, c.surface0, TEXT],
    ['running text', s.runningText, c.surface0, c.surface0, TEXT],
    ['awaiting text', s.awaitingText, c.surface0, c.surface0, TEXT],
    ['error text', s.errorText, c.surface0, c.surface0, TEXT],
    [
      'running text on raised',
      s.runningText,
      c.surfaceRaised,
      c.surface0,
      TEXT,
    ],
    [
      'awaiting text on raised',
      s.awaitingText,
      c.surfaceRaised,
      c.surface0,
      TEXT,
    ],
    ['error text on raised', s.errorText, c.surfaceRaised, c.surface0, TEXT],
    ['running graphic', s.running, c.surface0, c.surface0, GRAPHIC],
    ['awaiting graphic', s.awaiting, c.surface0, c.surface0, GRAPHIC],
    ['error graphic', s.error, c.surface0, c.surface0, GRAPHIC],
    ['idle on surface-0', s.idle, c.surface0, c.surface0, GRAPHIC],
    ['idle on surface-1', s.idle, c.surface1, c.surface0, GRAPHIC],
    ['idle on surface-raised', s.idle, c.surfaceRaised, c.surface0, GRAPHIC],
    ['idle on selected', s.idle, c.selected, c.surface0, GRAPHIC],
    ['completed tick on done', c.surface0, s.done, c.surface0, GRAPHIC],
  ]
}

describe('contrast', () => {
  for (const theme of THEMES) {
    for (const [label, fg, bg, base, target] of pairs(theme)) {
      test(`${theme}: ${label} clears ${target}:1`, () => {
        expect(contrastRatio(fg, bg, base)).toBeGreaterThanOrEqual(target)
      })
    }
  }

  test('the published figures still hold', () => {
    const l = COLOR_ROLES.light
    expect(contrastRatio(STATUS.light.running, l.surface0)).toBeCloseTo(7.51, 2)
    expect(contrastRatio(STATUS.light.awaitingText, l.surface0)).toBeCloseTo(
      5.69,
      2,
    )
    expect(contrastRatio(l.primaryForeground, l.primary)).toBeCloseTo(5.39, 2)
    expect(
      contrastRatio(COLOR_ROLES.dark.primary, COLOR_ROLES.dark.surface1),
    ).toBeCloseTo(6.78, 2)
  })

  test('idle reads quieter than running by lightness, not hue alone', () => {
    for (const theme of THEMES) {
      const c = COLOR_ROLES[theme]
      expect(contrastRatio(STATUS[theme].idle, c.surface1)).toBeLessThan(
        contrastRatio(STATUS[theme].running, c.surface1),
      )
    }
  })
})
