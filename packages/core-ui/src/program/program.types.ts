import type { AgentArt, AgentGlyphState, TabVisual } from '../agent/agent.types'
import type { ProgramLogoId } from './program.icons.gen'

/** A program's official logo, as sanitised SVG markup. */
export interface ProgramLogo {
  /** Display name, for the hover card and accessibility labels. */
  name: string
  /** The logo for light surfaces, and for dark ones when there is no `dark`. */
  light: string
  dark?: string
  /**
   * The logo has no dark variant and disappears on a dark tile, so it sits
   * on a light tile in the dark theme instead.
   */
  lightTileInDark?: true
}

/** A Lucide glyph, for a tool that has no brand of its own. */
export type ProgramGlyph =
  | 'activity'
  | 'server'
  | 'timer'
  | 'file-text'
  | 'search'
  | 'cloud'
  | 'globe'
  | 'lock'

/** How to draw one program. */
export type ProgramArt =
  | ({ kind: 'logo'; id: ProgramLogoId } & ProgramLogo)
  | { kind: 'glyph'; id: string; name: string; glyph: ProgramGlyph }
  /** Another agent running in the tab, drawn as its plain mark. */
  | { kind: 'agent'; id: string; name: string; art: AgentArt | null }

/** Everything a tab row needs to draw its icons. */
export interface TabIcons {
  /** The tab's state: the agent's mark and badge, or the shell's dot. */
  visual: TabVisual
  /**
   * The program to draw in place of the shell's dot: the tab has no agent
   * and runs a program with an icon. Null otherwise.
   */
  program: ProgramArt | null
  /** The other programs the tab is running, oldest first, for hover. */
  others: ProgramArt[]
  /**
   * A status reported by one of `others`. It belongs to that program's
   * entry in the hover card and never changes the row.
   */
  programReport?: { id: string; state: AgentGlyphState } | undefined
}
