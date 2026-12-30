import type { ProgramGlyph } from './program.types'

export { PROGRAM_ALIASES, PROGRAM_LOGOS } from './program.icons.gen'

/**
 * Tools with no brand of their own, drawn with a generic glyph rather than
 * a logo that would claim them for someone else.
 */
export const PROGRAM_GLYPHS: Record<string, ProgramGlyph> = {
  top: 'activity',
  htop: 'activity',
  btop: 'activity',
  btm: 'activity',
  gtop: 'activity',
  gotop: 'activity',
  ssh: 'server',
  mosh: 'server',
  et: 'server',
  sleep: 'timer',
  watch: 'timer',
  less: 'file-text',
  more: 'file-text',
  man: 'file-text',
  bat: 'file-text',
  rg: 'search',
  grep: 'search',
  find: 'search',
  fd: 'search',
  aws: 'cloud',
  sam: 'cloud',
  cdk: 'cloud',
  ngrok: 'globe',
  openssl: 'lock',
}

/** How many of a tab's other programs its row shows before a "+N". */
export const ROW_PROGRAMS = 3

/** How many programs the hover card names before "+N more". */
export const CARD_PROGRAMS = 5
