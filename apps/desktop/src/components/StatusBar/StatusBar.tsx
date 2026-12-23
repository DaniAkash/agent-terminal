import { StatusBarLeft } from '@/components/StatusBar/StatusBarLeft'
import { StatusBarRight } from '@/components/StatusBar/StatusBarRight'

/**
 * Workspace overview on the left, the active session on the right.
 *
 * Nothing wraps. As the window narrows the session group gives way in a
 * fixed order (PR title, then model, memory and pid) while the controls,
 * counts, update pill and folder keep their width. The empty middle is a
 * window drag region.
 */
export function StatusBar() {
  return (
    <div className="bg-status-bar text-status-fg border-status-bar-border text-caption flex h-(--h-statusbar) shrink-0 items-center overflow-hidden border-t px-1.5 whitespace-nowrap">
      <StatusBarLeft />
      <div data-tauri-drag-region className="h-full min-w-4 flex-1" />
      <StatusBarRight />
    </div>
  )
}
