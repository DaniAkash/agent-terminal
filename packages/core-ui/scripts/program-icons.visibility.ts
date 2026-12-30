/**
 * How much of a logo stands out from the tile it is drawn on, measured on
 * real pixels. A colour list cannot answer this: a logo that is mostly a
 * dark wordmark with one bright accent passes any colour test and still
 * disappears on a dark tile.
 *
 * Build-time and test-time only: resvg is a native module the apps never
 * load.
 */
import { Resvg } from '@resvg/resvg-js'
import { parseColor } from '../src/tokens/tokens.contrast'

/** A drawn pixel counts as visible at this contrast against the tile. */
const VISIBLE_CONTRAST = 2

/** Below this share of visible pixels, a logo needs the other tile. */
export const MIN_VISIBLE_SHARE = 0.5

function linear(channel: number): number {
  const c = channel / 255
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
}

function luminance(r: number, g: number, b: number): number {
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b)
}

/** The share of a logo's drawn pixels that stand out from `tile`, 0 to 1. */
export function visibleShare(svg: string, tile: string): number {
  const { r: tr, g: tg, b: tb } = parseColor(tile)
  const tileLum = luminance(tr, tg, tb)
  const px = new Resvg(svg, {
    fitTo: { mode: 'width', value: 32 },
    // Logos carry no text, and scanning system fonts per render is most of the cost.
    font: { loadSystemFonts: false },
  }).render().pixels
  let drawn = 0
  let visible = 0
  for (let i = 0; i < px.length; i += 4) {
    const a = (px[i + 3] ?? 0) / 255
    if (a < 0.5) continue
    drawn++
    const mix = (c: number, t: number) => c * a + t * (1 - a)
    const lum = luminance(
      mix(px[i] ?? 0, tr),
      mix(px[i + 1] ?? 0, tg),
      mix(px[i + 2] ?? 0, tb),
    )
    const [hi, lo] = lum > tileLum ? [lum, tileLum] : [tileLum, lum]
    if ((hi + 0.05) / (lo + 0.05) >= VISIBLE_CONTRAST) visible++
  }
  return drawn === 0 ? 0 : visible / drawn
}

/** Whether a logo needs the light tile in the dark theme. */
export function needsLightTile(dark: string, darkTile: string): boolean {
  return visibleShare(dark, darkTile) < MIN_VISIBLE_SHARE
}
