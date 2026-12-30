import { describe, expect, test } from 'bun:test'
import { AGENT_BRANDS } from '../agent/agent.registry'
import { logoNeedsLightTile } from './program.contrast'
import {
  PROGRAM_ALIASES,
  PROGRAM_GLYPHS,
  PROGRAM_LOGOS,
} from './program.registry'

const logos = Object.entries(PROGRAM_LOGOS)

/** The whole catalogue ships in both apps, so it has a ceiling. */
const BUDGET_BYTES = 290_000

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

  test('a logo with no dark variant sits on a light tile exactly when it needs one', () => {
    for (const [id, logo] of logos) {
      if (logo.dark) {
        expect(logo.lightTileInDark, id).toBeUndefined()
        continue
      }
      expect(logo.lightTileInDark === true, id).toBe(
        logoNeedsLightTile(logo.light),
      )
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
