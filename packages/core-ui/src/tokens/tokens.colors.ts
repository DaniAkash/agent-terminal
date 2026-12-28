import type { ColorRoles, Theme } from './tokens.types'

/**
 * The brand blue as designed. Both values sit outside sRGB, so what a
 * screen paints depends on the conversion; the apps paint the clipped
 * sRGB below (`PRIMARY_SRGB`), which is also what every published
 * contrast figure was measured on. A test holds the two together.
 */
export const PRIMARY_OKLCH = {
  light: { l: 0.5, c: 0.16, h: 228 },
  dark: { l: 0.68, c: 0.15, h: 225 },
} as const

const PRIMARY_SRGB = { light: '#0070aa', dark: '#00aadd' } as const

const INK = '20, 22, 25'
const PAPER = '230, 232, 235'

export const COLOR_ROLES: Record<Theme, ColorRoles> = {
  light: {
    surface0: '#ffffff',
    surface1: '#fafafa',
    surfaceRaised: '#ffffff',
    fg1: `rgba(${INK}, 0.9)`,
    fg2: `rgba(${INK}, 0.68)`,
    fg3: `rgba(${INK}, 0.6)`,
    fgDisabled: `rgba(${INK}, 0.38)`,
    hover: `rgba(${INK}, 0.04)`,
    selected: `rgba(${INK}, 0.075)`,
    pressed: `rgba(${INK}, 0.1)`,
    primary: PRIMARY_SRGB.light,
    primaryForeground: '#ffffff',
    primarySoft: 'rgba(0, 112, 170, 0.1)',
    destructive: '#c23648',
    windowBorder: 'rgba(0, 0, 0, 0.08)',
    inputBorder: 'rgba(0, 0, 0, 0.08)',
  },
  dark: {
    surface0: '#0e0f10',
    surface1: '#141517',
    surfaceRaised: '#1b1c1f',
    fg1: `rgba(${PAPER}, 0.92)`,
    fg2: `rgba(${PAPER}, 0.66)`,
    fg3: `rgba(${PAPER}, 0.52)`,
    fgDisabled: `rgba(${PAPER}, 0.34)`,
    hover: `rgba(${PAPER}, 0.05)`,
    selected: `rgba(${PAPER}, 0.09)`,
    pressed: `rgba(${PAPER}, 0.12)`,
    primary: PRIMARY_SRGB.dark,
    primaryForeground: '#000000',
    primarySoft: 'rgba(0, 170, 221, 0.14)',
    destructive: '#f7768e',
    windowBorder: 'rgba(255, 255, 255, 0.08)',
    inputBorder: 'rgba(255, 255, 255, 0.08)',
  },
}
