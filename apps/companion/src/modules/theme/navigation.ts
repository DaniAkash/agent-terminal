import {
  DarkTheme as RNDarkTheme,
  DefaultTheme as RNDefaultTheme,
  type Theme,
} from 'expo-router/react-navigation'
import { darkPalette, lightPalette, type Palette } from './palette'

/**
 * Compose a react-navigation Theme from the shared tokens, mapped onto its
 * six colour slots the way the desktop uses the same roles: primary for
 * the brand tint, the base surface behind screens and headers, fg-1 for
 * text, the window border for hairlines, destructive for badges.
 */
function toNavigationTheme(base: Theme, palette: Palette): Theme {
  return {
    ...base,
    colors: {
      ...base.colors,
      primary: palette.primary,
      background: palette.surface0,
      card: palette.surface0,
      text: palette.fg1,
      border: palette.windowBorder,
      notification: palette.destructive,
    },
  }
}

export const navigationLightTheme: Theme = toNavigationTheme(
  RNDefaultTheme,
  lightPalette,
)

export const navigationDarkTheme: Theme = toNavigationTheme(
  RNDarkTheme,
  darkPalette,
)
