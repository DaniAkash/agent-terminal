import {
  COLOR_ROLES,
  type ColorRoles,
  STATUS,
  type StatusColors,
  type Theme,
} from '@agent-terminal/core-ui'

/**
 * The companion's pre-token names, kept at their old values while the
 * screens move onto the shared roles.
 */
interface LegacyPalette {
  background: string
  foreground: string
  card: string
  cardForeground: string
  muted: string
  mutedForeground: string
  accent: string
  accentForeground: string
  accentSoft: string
  border: string
  input: string
  success: string
  warning: string
}

const LEGACY_ONLY: Record<
  Theme,
  Pick<
    LegacyPalette,
    'muted' | 'mutedForeground' | 'accent' | 'accentSoft' | 'success'
  >
> = {
  light: {
    muted: 'rgba(0, 0, 0, 0.03)',
    mutedForeground: 'rgba(0, 0, 0, 0.55)',
    accent: '#0082bf',
    accentSoft: 'rgba(0, 130, 191, 0.10)',
    success: '#2e8b3d',
  },
  dark: {
    muted: 'rgba(255, 255, 255, 0.04)',
    mutedForeground: 'rgba(255, 255, 255, 0.55)',
    accent: '#00aadd',
    accentSoft: 'rgba(0, 170, 221, 0.14)',
    success: '#9ece6a',
  },
}

function legacy(theme: Theme): LegacyPalette {
  const roles = COLOR_ROLES[theme]
  return {
    ...LEGACY_ONLY[theme],
    background: roles.surface0,
    foreground: roles.fg1,
    card: roles.surface0,
    cardForeground: roles.fg1,
    accentForeground: roles.primaryForeground,
    border: roles.windowBorder,
    input: roles.inputBorder,
    warning: STATUS[theme].awaiting,
  }
}

/**
 * Literal colours for renderers that cannot read a class (SVG fills, the
 * navigation theme, icon tints). The values come from the shared token
 * module, the same source the uniwind theme is generated from.
 */
export type Palette = ColorRoles & StatusColors & LegacyPalette

export const lightPalette: Palette = {
  ...COLOR_ROLES.light,
  ...STATUS.light,
  ...legacy('light'),
}

export const darkPalette: Palette = {
  ...COLOR_ROLES.dark,
  ...STATUS.dark,
  ...legacy('dark'),
}
