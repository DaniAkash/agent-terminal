import { useStore } from '@nanostores/react'
import { FOCUS_RING_INSET } from '@/lib/focus-ring'
import { cn } from '@/lib/utils'
import {
  $sidebarView,
  type SidebarView,
  setSidebarView,
} from '@/modules/stores/$sidebarView'

/* ---------------------------------------------------------------------------
 * SidebarViewToggle — segmented Workspaces / Recent switch.
 *
 * Two-option toggle rendered inline in the sidebar header. We don't reach
 * for shadcn Tabs here: adding a full Radix Tabs primitive for two
 * buttons that don't own their own panel content would be more code and
 * more indirection than the direct segmented control. The actual panel
 * swap is done by the Sidebar composer based on `$sidebarView`.
 * -------------------------------------------------------------------------*/

const OPTIONS: Array<{ value: SidebarView; label: string }> = [
  { value: 'workspaces', label: 'Workspaces' },
  { value: 'recent', label: 'Recent' },
]

export function SidebarViewToggle() {
  const current = useStore($sidebarView)
  return (
    <div className="border-sidebar-border bg-sidebar-active flex h-[24px] max-w-full items-center gap-0.5 rounded-sm border p-0.5">
      {/* No ARIA grouping: each button is self-labelled ("Workspaces" /
          "Recent") and carries its own aria-pressed state, which is what
          a screen reader needs. Adding a group role would just repeat
          what the button names already say. */}
      {OPTIONS.map((opt) => {
        const active = current === opt.value
        return (
          <button
            key={opt.value}
            type="button"
            aria-pressed={active}
            onClick={() => setSidebarView(opt.value)}
            className={cn(
              'text-caption h-full flex-1 rounded-xs px-2.5 leading-none font-medium transition-colors duration-(--dur-fast) ease-(--ease-standard)',
              // Active pill uses --background so it sits visibly above
              // the sidebar surface AND the inset track, regardless of
              // theme. shadow-sm reinforces the raised feel.
              active
                ? 'bg-background text-sidebar-fg-strong shadow-sm'
                : 'text-sidebar-fg hover:text-sidebar-fg-strong',
              FOCUS_RING_INSET,
            )}
          >
            {opt.label}
          </button>
        )
      })}
    </div>
  )
}
