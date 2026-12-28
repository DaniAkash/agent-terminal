import type { Theme } from './tokens.types'

/** Nested corners take the outer radius minus the padding between them. */
export const RADIUS = { xs: 4, sm: 6, md: 8, lg: 12, full: 999 } as const

/**
 * Drop shadows per theme. Each elevation also draws a 1px line in the
 * theme's window border; `elevationShadow` assembles the full value.
 */
export const ELEVATION: Record<Theme, { popover: string; dialog: string }> = {
  light: {
    popover: '0 8px 24px rgba(20, 22, 25, 0.12)',
    dialog: '0 24px 60px rgba(20, 22, 25, 0.18)',
  },
  dark: {
    popover: '0 12px 32px rgba(0, 0, 0, 0.5)',
    dialog: '0 24px 60px rgba(0, 0, 0, 0.55)',
  },
}

/** A CSS `box-shadow` value for an elevation, with `line` as its 1px edge. */
export function elevationShadow(
  theme: Theme,
  level: 'popover' | 'dialog',
  line: string,
): string {
  const layers = [`0 0 0 1px ${line}`, ELEVATION[theme].popover]
  if (level === 'dialog') layers.push(ELEVATION[theme].dialog)
  return layers.join(', ')
}

/** Durations in ms, and the one easing curve, as cubic-bezier control points. */
export const MOTION = {
  fast: 120,
  base: 180,
  collapse: 220,
  easing: [0.2, 0.8, 0.2, 1],
  pulseRing: 1600,
  breathe: 1800,
} as const

/** Desktop geometry in px. */
export const LAYOUT = {
  header: 38,
  row: 26,
  strip: 28,
  statusbar: 28,
  iconSlot: 16,
  dot: 6,
  minTarget: 24,
  cornerBadgeMin: 8,
  terminalPadding: { top: 0, side: 10, bottom: 2 },
} as const

/**
 * Where the phone deliberately departs from `LAYOUT`, kept here so the
 * departure is a decision rather than drift: touch needs 44pt targets and
 * rows, a phone needs every terminal column it can get, so its terminal
 * text is fixed at 12 and its side padding is 4 rather than 10.
 */
export const MOBILE_ADAPTATIONS = {
  minTouch: 44,
  rowMin: 44,
  terminalFontSize: 12,
  terminalPadding: { top: 0, side: 4, bottom: 2 },
} as const
