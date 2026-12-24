import { X } from 'lucide-react'
import { FOCUS_RING_INSET } from '@/lib/focus-ring'
import { cn } from '@/lib/utils'

/**
 * A tab row's trailing close button. It stays visible on the active row and
 * otherwise appears with hover or keyboard focus anywhere in the row, which
 * is what lets Tab reach it from the row's own button.
 */
export function SidebarTabClose({
  active,
  onClose,
}: {
  active: boolean
  onClose: () => void
}) {
  return (
    <button
      type="button"
      aria-label="Close tab"
      className={cn(
        'text-fg-3 hover:bg-hover hover:text-fg-1 active:bg-pressed size-6 shrink-0 items-center justify-center rounded-xs',
        active ? 'flex' : 'hidden group-focus-within:flex group-hover:flex',
        FOCUS_RING_INSET,
      )}
      // Keeps the press from starting a row drag.
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation()
        onClose()
      }}
    >
      <X size={12} aria-hidden="true" />
    </button>
  )
}
