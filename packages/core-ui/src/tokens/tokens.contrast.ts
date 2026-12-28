interface Rgba {
  r: number
  g: number
  b: number
  a: number
}

const RGBA =
  /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+)\s*)?\)$/

/** Parses `#rgb`, `#rrggbb`, `#rrggbbaa`, `rgb()` and `rgba()`; channels 0 to 255, alpha 0 to 1. */
export function parseColor(value: string): Rgba {
  const match = RGBA.exec(value.trim())
  if (match) {
    const [, r, g, b, a] = match
    return {
      r: Number(r),
      g: Number(g),
      b: Number(b),
      a: a === undefined ? 1 : Number(a),
    }
  }
  const hex = value.trim().replace(/^#/, '')
  const full =
    hex.length === 3
      ? hex
          .split('')
          .map((c) => c + c)
          .join('')
      : hex
  if (!/^[0-9a-f]{6}([0-9a-f]{2})?$/i.test(full)) {
    throw new RangeError(`not a colour: ${value}`)
  }
  const channel = (i: number) => Number.parseInt(full.slice(i, i + 2), 16)
  return {
    r: channel(0),
    g: channel(2),
    b: channel(4),
    a: full.length === 8 ? channel(6) / 255 : 1,
  }
}

/** `top` painted over an opaque `bottom`, the way a translucent fill reaches the screen. */
export function composite(top: string, bottom: string | Rgba): Rgba {
  const t = parseColor(top)
  const b = typeof bottom === 'string' ? parseColor(bottom) : bottom
  if (b.a < 1) throw new RangeError('composite needs an opaque base')
  const mix = (ct: number, cb: number) => ct * t.a + cb * (1 - t.a)
  return { r: mix(t.r, b.r), g: mix(t.g, b.g), b: mix(t.b, b.b), a: 1 }
}

function linear(channel: number): number {
  const c = channel / 255
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
}

export function relativeLuminance(color: Rgba): number {
  return (
    0.2126 * linear(color.r) +
    0.7152 * linear(color.g) +
    0.0722 * linear(color.b)
  )
}

/**
 * WCAG contrast of `foreground` on `background`. Translucent colours are
 * composited first: the background over `base`, then the foreground over
 * the result, which is how a tinted row or a faded label actually renders.
 */
export function contrastRatio(
  foreground: string,
  background: string,
  base = '#ffffff',
): number {
  const bg = composite(background, base)
  const fg = composite(foreground, bg)
  const [hi, lo] = [relativeLuminance(fg), relativeLuminance(bg)].sort(
    (x, y) => y - x,
  ) as [number, number]
  return (hi + 0.05) / (lo + 0.05)
}

function toHex(color: Rgba): string {
  const byte = (c: number) => Math.round(c).toString(16).padStart(2, '0')
  return `#${byte(color.r)}${byte(color.g)}${byte(color.b)}`
}

function gamma(c: number): number {
  const abs = Math.abs(c)
  if (abs <= 0.0031308) return c * 12.92
  return (Math.sign(c) || 1) * (1.055 * abs ** (1 / 2.4) - 0.055)
}

/**
 * `oklch(l c h)` to `#rrggbb`, clipping each channel to sRGB. This is the
 * path uniwind takes at build time (culori to rgb, then `formatHex`), so
 * it predicts exactly what the phone paints for an out-of-gamut colour.
 */
export function oklchToSrgbHex(l: number, c: number, h: number): string {
  const rad = (h * Math.PI) / 180
  const a = c * Math.cos(rad)
  const b = c * Math.sin(rad)
  const l_ = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const m_ = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s_ = (l - 0.0894841775 * a - 1.291485548 * b) ** 3
  const lin = [
    4.0767416621 * l_ - 3.3077115913 * m_ + 0.2309699292 * s_,
    -1.2684380046 * l_ + 2.6097574011 * m_ - 0.3413193965 * s_,
    -0.0041960863 * l_ - 0.7034186147 * m_ + 1.707614701 * s_,
  ]
  const [r, g, bl] = lin.map(
    (v) => Math.min(1, Math.max(0, gamma(v))) * 255,
  ) as [number, number, number]
  return toHex({ r, g, b: bl, a: 1 })
}
