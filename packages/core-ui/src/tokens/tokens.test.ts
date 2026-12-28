import { describe, expect, test } from 'bun:test'
import { STATE_COLORS } from '../agent/agent.registry'
import { COLOR_ROLES, PRIMARY_OKLCH } from './tokens.colors'
import { oklchToSrgbHex, parseColor } from './tokens.contrast'
import {
  ELEVATION,
  elevationShadow,
  LAYOUT,
  MOBILE_ADAPTATIONS,
} from './tokens.geometry'
import { STATUS } from './tokens.status'
import { coreThemeHex, rgbHex, TERMINAL_THEMES } from './tokens.terminal'
import { TYPE_SCALE } from './tokens.type'
import type { Theme } from './tokens.types'

const THEMES: Theme[] = ['light', 'dark']

describe('oklch conversion', () => {
  test('the stored primary is the clipped sRGB of the designed oklch', () => {
    for (const theme of THEMES) {
      const { l, c, h } = PRIMARY_OKLCH[theme]
      expect(oklchToSrgbHex(l, c, h)).toBe(COLOR_ROLES[theme].primary)
    }
  })

  test('matches what uniwind emitted for the old companion accent', () => {
    expect(oklchToSrgbHex(0.55, 0.18, 225)).toBe('#0082bf')
  })

  test('an in-gamut colour survives the round trip', () => {
    expect(oklchToSrgbHex(1, 0, 0)).toBe('#ffffff')
    expect(oklchToSrgbHex(0, 0, 0)).toBe('#000000')
  })

  test('primary soft is primary at low alpha', () => {
    for (const theme of THEMES) {
      const soft = parseColor(COLOR_ROLES[theme].primarySoft)
      const solid = parseColor(COLOR_ROLES[theme].primary)
      expect({ r: soft.r, g: soft.g, b: soft.b }).toEqual({
        r: solid.r,
        g: solid.g,
        b: solid.b,
      })
      expect(soft.a).toBeLessThan(0.2)
    }
  })
})

describe('shape', () => {
  test('both themes define the same roles and statuses', () => {
    expect(Object.keys(COLOR_ROLES.dark).sort()).toEqual(
      Object.keys(COLOR_ROLES.light).sort(),
    )
    expect(Object.keys(STATUS.dark).sort()).toEqual(
      Object.keys(STATUS.light).sort(),
    )
    expect(Object.keys(ELEVATION.dark).sort()).toEqual(
      Object.keys(ELEVATION.light).sort(),
    )
  })

  test('every colour parses', () => {
    for (const theme of THEMES) {
      for (const value of [
        ...Object.values(COLOR_ROLES[theme]),
        ...Object.values(STATUS[theme]),
      ]) {
        expect(() => parseColor(value)).not.toThrow()
      }
    }
  })

  test('done follows running and warning follows awaiting', () => {
    for (const theme of THEMES) {
      const s = STATUS[theme]
      expect([s.done, s.doneText]).toEqual([s.running, s.runningText])
      expect([s.warning, s.warningText]).toEqual([s.awaiting, s.awaitingText])
    }
  })

  test('the badge colours are the status tokens', () => {
    for (const theme of THEMES) {
      expect(STATE_COLORS[theme]).toEqual({
        running: STATUS[theme].running,
        awaiting: STATUS[theme].awaiting,
        error: STATUS[theme].error,
      })
    }
  })

  test('terminal palettes are 16 opaque RGB integers', () => {
    for (const theme of THEMES) {
      const t = TERMINAL_THEMES[theme]
      expect(t.palette).toHaveLength(16)
      for (const value of [
        t.background,
        t.foreground,
        t.cursor,
        ...t.palette,
      ]) {
        expect(Number.isInteger(value) && value >= 0 && value <= 0xffffff).toBe(
          true,
        )
      }
    }
  })

  test('the terminal background is the theme surface', () => {
    for (const theme of THEMES) {
      expect(rgbHex(TERMINAL_THEMES[theme].background)).toBe(
        COLOR_ROLES[theme].surface0,
      )
    }
  })

  test('the core reports the palette foreground and background', () => {
    expect(coreThemeHex(TERMINAL_THEMES.light)).toEqual({
      foregroundColor: '#333333',
      backgroundColor: '#ffffff',
    })
    expect(rgbHex(0x00000a)).toBe('#00000a')
  })

  test('weights stay within the scale', () => {
    for (const step of Object.values(TYPE_SCALE)) {
      expect(step.lineHeight).toBeGreaterThan(step.size)
    }
  })

  test('mobile adaptations only ever grow touch targets', () => {
    expect(MOBILE_ADAPTATIONS.minTouch).toBeGreaterThanOrEqual(44)
    expect(MOBILE_ADAPTATIONS.minTouch).toBeGreaterThan(LAYOUT.minTarget)
    expect(MOBILE_ADAPTATIONS.rowMin).toBeGreaterThan(LAYOUT.row)
  })

  test('a dialog shadow stacks on the popover shadow', () => {
    expect(elevationShadow('light', 'dialog', 'red')).toBe(
      `0 0 0 1px red, ${ELEVATION.light.popover}, ${ELEVATION.light.dialog}`,
    )
    expect(elevationShadow('dark', 'popover', 'red')).toBe(
      `0 0 0 1px red, ${ELEVATION.dark.popover}`,
    )
  })
})

describe('parseColor', () => {
  test('reads every notation the tokens use', () => {
    expect(parseColor('#fff')).toEqual({ r: 255, g: 255, b: 255, a: 1 })
    expect(parseColor('#0070aa')).toEqual({ r: 0, g: 112, b: 170, a: 1 })
    expect(parseColor('#00000080').a).toBeCloseTo(0.5, 2)
    expect(parseColor('rgba(20, 22, 25, 0.9)')).toEqual({
      r: 20,
      g: 22,
      b: 25,
      a: 0.9,
    })
    expect(() => parseColor('oklch(0.5 0.1 200)')).toThrow(RangeError)
  })
})
