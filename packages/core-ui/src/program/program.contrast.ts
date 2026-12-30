import { COLOR_ROLES } from '../tokens/tokens.colors'
import { contrastRatio, parseColor } from '../tokens/tokens.contrast'

/** The tile a logo sits on in the dark theme. */
export const DARK_TILE = COLOR_ROLES.dark.surfaceRaised

/** Below this, a logo's brightest colour is lost against the dark tile. */
const MIN_CONTRAST = 2

const NAMED: Record<string, string> = {
  black: '#000000',
  white: '#ffffff',
  currentcolor: '#000000',
}

/** Every opaque colour a logo paints with, as `#rrggbb`. */
export function logoColours(svg: string): string[] {
  const values = [
    ...svg.matchAll(
      /(?:fill|stroke|stop-color)\s*[=:]\s*"?\s*([^";)\s]+(?:\([^)]*\))?)/gi,
    ),
  ].map((m) => (m[1] ?? '').trim().toLowerCase())
  const colours = values
    .map((v) => NAMED[v] ?? v)
    .filter((v) => v !== 'none' && !v.startsWith('url('))
    .flatMap((v) => {
      try {
        const c = parseColor(v)
        return c.a < 0.5 ? [] : [v]
      } catch {
        return []
      }
    })
  // Shapes with no fill of their own paint black.
  return colours.length > 0 ? colours : ['#000000']
}

/**
 * Whether a logo with no dark variant needs a light tile in the dark
 * theme: none of its colours reaches 2:1 against the dark tile.
 */
export function logoNeedsLightTile(svg: string): boolean {
  return logoColours(svg).every(
    (c) => contrastRatio(c, DARK_TILE) < MIN_CONTRAST,
  )
}
