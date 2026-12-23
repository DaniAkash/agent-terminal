import { useStore } from '@nanostores/react'
import { PanelLeftClose, PanelLeftOpen } from 'lucide-react'
import { Hint } from '@/components/Hint'
import { STATUS_BAR_BUTTON } from '@/components/StatusBar/status-bar.constants'
import { cn } from '@/lib/utils'
import {
  $sidebarVisible,
  toggleSidebarVisible,
} from '@/modules/stores/$sidebarVisible'

/**
 * Hides the sidebar from its own header and shows it again from the title
 * strip that replaces it. ⌘B, wired in WorkspaceLayout, calls the same
 * `toggleSidebarVisible`.
 */
export function SidebarRevealButton() {
  const visible = useStore($sidebarVisible)
  const label = visible ? 'Hide sidebar' : 'Show sidebar'
  const Icon = visible ? PanelLeftClose : PanelLeftOpen
  return (
    <Hint label={label} keys="⌘B" side="bottom">
      <button
        type="button"
        aria-label={label}
        aria-pressed={visible}
        onClick={toggleSidebarVisible}
        className={cn(STATUS_BAR_BUTTON, 'w-6 px-0')}
      >
        <Icon size={14} aria-hidden="true" />
      </button>
    </Hint>
  )
}
