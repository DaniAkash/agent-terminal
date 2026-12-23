import { FOCUS_RING } from '@/lib/focus-ring'
import { cn } from '@/lib/utils'

/** A 24px control in the status bar: icon only, or icon plus a short label. */
export const STATUS_BAR_BUTTON = cn(
  'text-fg-2 hover:bg-hover hover:text-fg-1 active:bg-pressed aria-expanded:bg-hover aria-expanded:text-fg-1 inline-flex h-6 min-w-6 shrink-0 items-center justify-center gap-1 rounded-sm px-1.5 transition-colors duration-(--dur-fast)',
  FOCUS_RING,
)
