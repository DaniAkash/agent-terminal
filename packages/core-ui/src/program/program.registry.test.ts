import { describe, expect, test } from 'bun:test'
import {
  MIN_VISIBLE_SHARE,
  needsLightTile,
  visibleShare,
} from '../../scripts/program-icons.visibility'
import { AGENT_BRANDS } from '../agent/agent.registry'
import { DARK_TILE } from './program.contrast'
import {
  PROGRAM_ALIASES,
  PROGRAM_GLYPHS,
  PROGRAM_LOGOS,
} from './program.registry'

const logos = Object.entries(PROGRAM_LOGOS)

/** The whole catalogue ships in both apps, so it has a ceiling. */
const BUDGET_BYTES = 260_000

/** Wider than this and a logo is a wordmark, a smudge at 14px. */
const MAX_ASPECT = 1.6

describe('program catalogue', () => {
  test('every key names a logo that exists', () => {
    for (const [key, id] of Object.entries(PROGRAM_ALIASES)) {
      expect(PROGRAM_LOGOS[id], key).toBeDefined()
    }
  })

  test('no key is claimed twice, and none shadows an agent', () => {
    for (const key of Object.keys(PROGRAM_GLYPHS)) {
      expect(PROGRAM_ALIASES[key], key).toBeUndefined()
    }
    for (const key of Object.keys(AGENT_BRANDS)) {
      expect(PROGRAM_ALIASES[key], key).toBeUndefined()
    }
  })

  test('keys use the program key charset', () => {
    for (const key of [
      ...Object.keys(PROGRAM_ALIASES),
      ...Object.keys(PROGRAM_GLYPHS),
    ]) {
      expect(key).toMatch(/^[a-z0-9_.+-]{1,32}$/)
    }
  })

  test('every logo is inert, self-contained SVG with prefixed ids', () => {
    for (const [id, logo] of logos) {
      for (const svg of [logo.light, logo.dark].filter(
        (s) => s !== undefined,
      )) {
        expect(
          svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"'),
          id,
        ).toBe(true)
        expect(svg, id).not.toMatch(/<script|<foreignObject|<style|\son\w+=/i)
        expect(svg, id).not.toMatch(/href="(?!#)/)
        // An attribute whose namespace is not declared stops the logo parsing.
        expect(svg, id).not.toMatch(/\s(?!xlink:|xmlns)[a-zA-Z]+:[\w-]+="/)
        for (const [, ref] of svg.matchAll(/\sid="([^"]+)"/g)) {
          expect(ref?.startsWith(`${id}-`), `${id}: ${ref}`).toBe(true)
        }
      }
    }
  })

  test('a logo sits on the light tile in the dark theme exactly when it needs one', () => {
    for (const [id, logo] of logos) {
      expect(logo.lightTileInDark === true, id).toBe(
        needsLightTile(logo.dark ?? logo.light, DARK_TILE),
      )
    }
  })

  test('every logo stands out from the tile it is drawn on, in both themes', () => {
    for (const [id, logo] of logos) {
      const dark = logo.lightTileInDark
        ? visibleShare(logo.light, '#ffffff')
        : visibleShare(logo.dark ?? logo.light, DARK_TILE)
      expect(dark, `${id} in the dark theme`).toBeGreaterThanOrEqual(
        MIN_VISIBLE_SHARE,
      )
    }
  })

  test('no logo is a wordmark too wide to read at tab size', () => {
    for (const [id, logo] of logos) {
      const [, , w = 0, h = 1] = (
        logo.light.match(/viewBox="([^"]+)"/)?.[1] ?? ''
      )
        .split(/[\s,]+/)
        .map(Number)
      expect(w / h, id).toBeLessThanOrEqual(MAX_ASPECT)
    }
  })

  test('no logo needs masks, filters or wide-gamut colours to draw', () => {
    for (const [id, logo] of logos) {
      for (const svg of [logo.light, logo.dark].filter(
        (x) => x !== undefined,
      )) {
        expect(svg, id).not.toMatch(/<mask|<filter|mask-type|color\(/)
      }
    }
  })

  test('the catalogue stays inside its size budget', () => {
    const bytes = logos.reduce(
      (n, [, l]) => n + l.light.length + (l.dark?.length ?? 0),
      0,
    )
    expect(bytes).toBeLessThanOrEqual(BUDGET_BYTES)
  })
})
