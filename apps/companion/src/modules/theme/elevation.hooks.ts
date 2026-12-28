import { elevationShadow } from '@agent-terminal/core-ui'
import { usePalette, useScheme } from './theme.hooks'

/**
 * The desktop's elevation as a React Native boxShadow: a 1px edge in the
 * window border plus the theme's drop shadow. A style rather than a class,
 * because the shadow's edge colour comes from another token.
 */
export function useElevation(level: 'popover' | 'dialog'): {
  boxShadow: string
} {
  return {
    boxShadow: elevationShadow(useScheme(), level, usePalette().windowBorder),
  }
}
