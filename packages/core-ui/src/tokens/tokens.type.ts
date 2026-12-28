import type { TypeStep } from './tokens.types'

/** The only type sizes either app uses, in px (points on the phone). */
export const TYPE_SCALE = {
  caption: { size: 11, lineHeight: 14 },
  label: { size: 12, lineHeight: 16 },
  body: { size: 13, lineHeight: 18 },
  title: { size: 15, lineHeight: 20, weight: 600 },
  display: { size: 22, lineHeight: 26 },
  monoLabel: { size: 12, lineHeight: 16, mono: true },
  monoCaption: { size: 11, lineHeight: 14, mono: true },
} as const satisfies Record<string, TypeStep>

export const FONT_WEIGHTS = [400, 500, 600] as const

/**
 * Chrome mono family names. The desktop bundles the variable font; React
 * Native resolves one family name, never a stack, so the phone registers
 * static faces under a single name.
 */
export const FONT_FAMILIES = {
  monoDesktop: 'JetBrains Mono Variable',
  monoNative: 'JetBrains Mono',
} as const
