import { TERMINAL_THEMES } from '@agent-terminal/core-ui'
import type { TerminalThemeColors } from '@wterm/dom'

// The palettes live in packages/core-ui so the companion paints the same
// terminal; wterm's notes on their shape are kept there with them.
export const DARK_THEME: TerminalThemeColors = TERMINAL_THEMES.dark
export const LIGHT_THEME: TerminalThemeColors = TERMINAL_THEMES.light

/**
 * The palette for a resolved theme preference.
 *
 * `index.html` always writes a resolved value to `data-theme`, so that is
 * the source of truth; the media query is only a fallback for the case
 * where that inline script failed.
 */
export function terminalTheme(
  docTheme: string | null,
  prefersDark: boolean,
): TerminalThemeColors {
  const useDark =
    docTheme === 'dark' ? true : docTheme === 'light' ? false : prefersDark
  return useDark ? DARK_THEME : LIGHT_THEME
}

/** The OSC 10 and OSC 11 colours the core reports, as `#RRGGBB`. */
export function coreThemeHex(colors: TerminalThemeColors): {
  foregroundColor: string
  backgroundColor: string
} {
  const hex = (value: number) => `#${value.toString(16).padStart(6, '0')}`
  return {
    foregroundColor: hex(colors.foreground),
    backgroundColor: hex(colors.background),
  }
}
