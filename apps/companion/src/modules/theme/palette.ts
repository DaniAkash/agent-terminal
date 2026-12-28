import {
  COLOR_ROLES,
  type ColorRoles,
  STATUS,
  type StatusColors,
} from '@agent-terminal/core-ui'

/**
 * Literal colours for renderers that cannot read a class (SVG fills, the
 * navigation theme, icon tints). The values come from the shared token
 * module, the same source the uniwind theme is generated from.
 */
export type Palette = ColorRoles & StatusColors

export const lightPalette: Palette = { ...COLOR_ROLES.light, ...STATUS.light }

export const darkPalette: Palette = { ...COLOR_ROLES.dark, ...STATUS.dark }
