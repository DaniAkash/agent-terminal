import { useStore } from '@nanostores/react'
import { LinuxCloseButton } from '@/components/LinuxCloseButton'
import { cn } from '@/lib/utils'
import { isLinux } from '@/modules/platform'
import { $sidebarView } from '@/modules/stores/$sidebarView'
import { $sidebarVisible } from '@/modules/stores/$sidebarVisible'
import { SidebarNewTabButton } from './SidebarNewTabButton'
import { SidebarRecent } from './SidebarRecent'
import { SidebarResizeHandle } from './SidebarResizeHandle'
import { SidebarRevealButton } from './SidebarRevealButton'
import { SidebarViewToggle } from './SidebarViewToggle'
import { SidebarWorkspaces } from './SidebarWorkspaces'

/* ---------------------------------------------------------------------------
 * Sidebar: thin composer.
 *
 * A 38px header that is the window's drag region (macOS traffic lights,
 * hide button, new tab, Linux close), the Projects / Recent toggle on its
 * own row, and
 * a scroll-clip body that swaps between SidebarWorkspaces and SidebarRecent
 * on `$sidebarView`.
 *
 * Returns `null` when `$sidebarVisible` is false: the sidebar is fully
 * hidden, not a minified icon rail.
 * -------------------------------------------------------------------------*/

export function Sidebar() {
  const visible = useStore($sidebarVisible)
  const view = useStore($sidebarView)

  if (!visible) return null

  return (
    <div className="border-sidebar-border bg-sidebar relative flex h-full w-[var(--sidebar-width)] min-w-[var(--sidebar-width)] flex-col border-r">
      <div
        data-tauri-drag-region
        className={cn(
          'flex h-(--h-header) shrink-0 items-center gap-1 pr-2',
          // macOS draws the traffic lights over this corner of the web view.
          isLinux ? 'pl-2' : 'pl-(--w-traffic-lights)',
        )}
      >
        <SidebarRevealButton />
        <div data-tauri-drag-region className="h-full flex-1" />
        <SidebarNewTabButton />
        <LinuxCloseButton />
      </div>

      <div className="border-sidebar-border flex h-7 shrink-0 items-center border-b px-2 pb-1">
        <SidebarViewToggle />
      </div>

      {/* Body: scrolls vertically; scrollbar hidden, bottom shadow
          gives a visual cue when more content exists below. */}
      <div className="relative min-h-0 flex-1 overflow-hidden">
        <div className="h-full [scrollbar-width:none] overflow-y-auto py-1.5 [&::-webkit-scrollbar]:hidden">
          {view === 'workspaces' ? <SidebarWorkspaces /> : <SidebarRecent />}
        </div>

        {/* Bottom shadow: signals overflowing content */}
        <div
          className="pointer-events-none absolute right-0 bottom-0 left-0 h-8"
          style={{
            background:
              'linear-gradient(to top, var(--color-sidebar) 20%, transparent)',
          }}
        />
      </div>

      <SidebarResizeHandle />
    </div>
  )
}
