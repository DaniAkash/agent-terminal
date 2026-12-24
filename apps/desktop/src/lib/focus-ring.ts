// Every custom control shows the same 2px ring in --ring on keyboard focus.
// Rows draw it inside their bounds so a neighbouring row never covers it.

export const FOCUS_RING =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring'

export const FOCUS_RING_INSET =
  'focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring'
