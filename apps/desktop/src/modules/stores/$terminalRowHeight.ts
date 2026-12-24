import { atom } from 'nanostores'

/** The active terminal's measured row height in px, 0 until one has rendered. */
export const $terminalRowHeight = atom(0)
