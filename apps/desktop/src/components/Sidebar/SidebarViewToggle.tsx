import { useStore } from '@nanostores/react'
import { SegmentedControl } from '@/components/SegmentedControl'
import {
  $sidebarView,
  type SidebarView,
  setSidebarView,
} from '@/modules/stores/$sidebarView'

const OPTIONS: Array<{ value: SidebarView; label: string }> = [
  { value: 'workspaces', label: 'Workspaces' },
  { value: 'recent', label: 'Recent' },
]

/**
 * Workspaces / Recent switch on its own row under the sidebar header. The
 * panel swap itself is done by the Sidebar composer from `$sidebarView`.
 */
export function SidebarViewToggle() {
  const current = useStore($sidebarView)
  return (
    <SegmentedControl
      options={OPTIONS}
      value={current}
      onChange={setSidebarView}
      className="w-full"
    />
  )
}
