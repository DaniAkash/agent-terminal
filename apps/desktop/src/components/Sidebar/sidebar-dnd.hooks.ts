import { useDroppable } from '@dnd-kit/core'
import { useSortable } from '@dnd-kit/sortable'
import { useStore } from '@nanostores/react'
import {
  intoDndId,
  projectDndId,
} from '@/components/Sidebar/sidebar-dnd.helpers'
import { $sidebarDrag } from '@/modules/stores/$sidebarDrag'

/**
 * The project row in the sidebar's one drag and drop context. It sorts among
 * projects by its header, and while a tab is dragged it takes the tab through
 * its row alone, which then shows as the drop target. While a project is
 * dragged it shows where that project would land against it.
 */
export function useProjectDnd(projectId: string) {
  const drag = useStore($sidebarDrag)
  const tabDrag = drag?.kind === 'tab'
  const { attributes, ...sortable } = useSortable({
    id: projectDndId(projectId),
    data: { type: 'project', projectId },
    disabled: { droppable: tabDrag },
  })
  const { role: _role, ...safeAttributes } = attributes
  const { setNodeRef: setDropRef } = useDroppable({
    id: intoDndId(projectId),
    data: { type: 'into', projectId },
    disabled: !tabDrag,
  })
  const isDropTarget =
    tabDrag &&
    drag.target?.kind === 'project' &&
    drag.target.projectId === projectId
  /** Where a dragged project would land against this one, if here. */
  const line =
    drag?.kind === 'project' &&
    drag.target?.kind === 'line' &&
    drag.target.projectId === projectId
      ? drag.target.edge
      : null
  return {
    ...sortable,
    safeAttributes,
    setDropRef,
    isDropTarget,
    line,
    dragging: drag !== null,
  }
}
