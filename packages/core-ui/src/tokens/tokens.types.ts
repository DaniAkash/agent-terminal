export type Theme = 'light' | 'dark'

/** Colour roles both apps paint with, as sRGB strings (hex or `rgba()`). */
export interface ColorRoles {
  surface0: string
  surface1: string
  surfaceRaised: string
  fg1: string
  fg2: string
  fg3: string
  fgDisabled: string
  hover: string
  selected: string
  pressed: string
  primary: string
  primaryForeground: string
  primarySoft: string
  destructive: string
  windowBorder: string
  inputBorder: string
}

/**
 * Status colours. The plain keys are graphics (dots, badges, rings); the
 * `Text` keys are the same intent darkened where needed so it clears AA
 * as text.
 */
export interface StatusColors {
  running: string
  runningText: string
  done: string
  doneText: string
  awaiting: string
  awaitingText: string
  error: string
  errorText: string
  idle: string
  warning: string
  warningText: string
}

export interface TypeStep {
  size: number
  lineHeight: number
  weight?: number
  mono?: boolean
}

/**
 * A terminal palette in the shape wterm's `setThemeColors` takes: opaque
 * integer RGB, and exactly 16 ANSI entries. Declared structurally so this
 * package needs no wterm import.
 */
export interface TerminalPalette {
  background: number
  foreground: number
  cursor: number
  palette: readonly number[]
}
