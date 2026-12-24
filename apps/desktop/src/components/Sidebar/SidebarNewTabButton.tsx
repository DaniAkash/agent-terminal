import { Plus } from 'lucide-react'
import { Hint } from '@/components/Hint'
import { STATUS_BAR_BUTTON } from '@/components/StatusBar/status-bar.constants'
import { cn } from '@/lib/utils'
import {
  $activeProjectId,
  openNewTabInProject,
} from '@/modules/stores/$navigation'

/** New tab in the active project, the same action as ⌘T. */
export function SidebarNewTabButton() {
  return (
    <Hint label="New tab" keys="⌘T" side="bottom">
      <button
        type="button"
        aria-label="New tab"
        onClick={() => openNewTabInProject($activeProjectId.get())}
        className={cn(STATUS_BAR_BUTTON, 'w-6 px-0')}
      >
        <Plus size={14} aria-hidden="true" />
      </button>
    </Hint>
  )
}
