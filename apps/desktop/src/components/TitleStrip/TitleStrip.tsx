import { useStore } from '@nanostores/react'
import { Hint } from '@/components/Hint'
import { LinuxCloseButton } from '@/components/LinuxCloseButton'
import { SidebarRevealButton } from '@/components/Sidebar/SidebarRevealButton'
import { TabChip } from '@/components/TabChip/TabChip'
import { FOCUS_RING_INSET } from '@/lib/focus-ring'
import { cn } from '@/lib/utils'
import { isLinux } from '@/modules/platform'
import { $activeProjectId, $activeTabId } from '@/modules/stores/$navigation'
import { $projects } from '@/modules/stores/$projects'
import { $sidebarVisible } from '@/modules/stores/$sidebarVisible'
import { $tabMeta } from '@/modules/stores/$tabMeta'
import { setTabSwitcherOpen } from '@/modules/stores/$tabSwitcher'
import {
  resolveTabLabel,
  runtimeKeyOf,
} from '@/screens/workspace/workspace.helpers'

/**
 * The 28px strip above the terminal while the sidebar is hidden. It keeps
 * the macOS traffic lights off the terminal, is the window's drag region,
 * offers the way back to the sidebar and names the active tab, whose label
 * opens the ⌘P switcher. With the sidebar visible its selected row names
 * the tab, so only a 10px band in the terminal's colour is left, which keeps
 * the whole top edge of the window draggable.
 */
export function TitleStrip() {
  const sidebarVisible = useStore($sidebarVisible)
  const projects = useStore($projects)
  const activeProjectId = useStore($activeProjectId)
  const activeTabIds = useStore($activeTabId)
  const allTabMeta = useStore($tabMeta)

  if (sidebarVisible) {
    return (
      <div
        data-tauri-drag-region
        className="bg-terminal h-(--h-drag-strip) shrink-0"
      />
    )
  }

  const project = projects.find((p) => p.id === activeProjectId)
  const tab = project?.tabs.find((t) => t.id === activeTabIds[project.id])
  const tabKey = project && tab ? runtimeKeyOf(project.id, tab) : ''

  return (
    <div
      data-tauri-drag-region
      className={cn(
        'bg-terminal flex h-(--h-strip) shrink-0 items-center gap-1 pr-2',
        // macOS draws the traffic lights over this corner of the web view.
        isLinux ? 'pl-2' : 'pl-(--w-traffic-lights)',
      )}
    >
      <SidebarRevealButton />
      {project && tab && (
        <Hint label="Switch tab" keys="⌘P" side="bottom">
          <button
            type="button"
            onClick={() => setTabSwitcherOpen(true)}
            className={cn(
              'hover:bg-hover active:bg-pressed flex h-6 min-w-0 items-center gap-2 rounded-sm px-1.5',
              FOCUS_RING_INSET,
            )}
          >
            <span className="flex w-4 shrink-0 items-center justify-center">
              <TabChip tabId={tabKey} density="compact" active />
            </span>
            <span className="text-mono-label text-fg-1 min-w-0 truncate font-mono">
              {resolveTabLabel(tab, allTabMeta[tabKey]?.cwd)}
            </span>
            <span className="text-label text-fg-3 min-w-0 shrink-[2] truncate">
              {project.name}
            </span>
          </button>
        </Hint>
      )}
      <div data-tauri-drag-region className="h-full flex-1" />
      <LinuxCloseButton />
    </div>
  )
}
