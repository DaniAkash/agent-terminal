// Script-side copies of the geometry variables in index.css (`--h-header`,
// `--h-row`), for layout math that CSS cannot do. Change both together.

export const HEADER_HEIGHT = 38

/** The sidebar project row's collapse animation is computed from this. */
export const ROW_HEIGHT = 26

/** Padding inside the terminal host; the gap above the first row lives in the drag strip instead. */
export const TERMINAL_PADDING = { top: 0, side: 10, bottom: 2 } as const

/** The least room above the first terminal row: sidebar shown, and sidebar hidden with the 28px title bar. */
export const DRAG_STRIP_MIN = 20
export const TITLE_STRIP_MIN = 38
