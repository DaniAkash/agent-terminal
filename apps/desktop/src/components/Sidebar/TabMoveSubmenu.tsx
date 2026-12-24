import { useStore } from '@nanostores/react'
import { focusMovedTab } from '@/components/Sidebar/sidebar-dnd.helpers'
import {
  ContextMenuItem,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
} from '@/components/ui/context-menu'
import { $openingTabs } from '@/modules/stores/$openingTabs'
import { $projects } from '@/modules/stores/$projects'
import { moveTabAndAnnounce } from '@/modules/tab-move/move-announce'
import { MOVE_TO_PROJECT } from '@/modules/tab-move/tab-move.copy'
import { runtimeKeyOf } from '@/screens/workspace/workspace.helpers'
import type { Tab } from '@/screens/workspace/workspace.types'

/**
 * "Move to project" in a tab's menu: the keyboard path for moving a tab,
 * listing every other project in sidebar order. The tab goes to the end of
 * the one picked and keeps focus.
 */
export function TabMoveSubmenu({
  projectId,
  tab,
}: {
  projectId: string
  tab: Tab
}) {
  const projects = useStore($projects)
  const starting = useStore($openingTabs).has(runtimeKeyOf(projectId, tab))
  const others = projects.filter((p) => p.id !== projectId)
  if (others.length === 0) return null

  function moveTo(toProjectId: string) {
    const key = moveTabAndAnnounce({ projectId, tabId: tab.id }, toProjectId)
    if (key) focusMovedTab(key)
  }

  return (
    <ContextMenuSub>
      <ContextMenuSubTrigger disabled={starting}>
        {MOVE_TO_PROJECT}
      </ContextMenuSubTrigger>
      <ContextMenuSubContent className="w-44">
        {others.map((p) => (
          <ContextMenuItem key={p.id} onClick={() => moveTo(p.id)}>
            <span className="min-w-0 truncate">{p.name}</span>
          </ContextMenuItem>
        ))}
      </ContextMenuSubContent>
    </ContextMenuSub>
  )
}
