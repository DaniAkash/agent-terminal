import type { Announcements } from '@dnd-kit/core'
import { dragItemOf } from '@/components/Sidebar/sidebar-dnd.helpers'
import { $projects } from '@/modules/stores/$projects'
import {
  notMovedCopy,
  pickedUpCopy,
  projectMovedCopy,
  projectPositionCopy,
} from '@/modules/tab-move/tab-move.copy'

/** dnd-kit's own live region speaks for project drags; tabs use ours. */
function projectNameOf(data: Parameters<typeof dragItemOf>[0]) {
  const item = dragItemOf(data)
  if (item?.type !== 'project') return null
  const projects = $projects.get()
  const index = projects.findIndex((p) => p.id === item.projectId)
  return index < 0
    ? null
    : {
        name: projects[index].name,
        position: index + 1,
        total: projects.length,
      }
}

export const PROJECT_ANNOUNCEMENTS: Announcements = {
  onDragStart: ({ active }) => {
    const project = projectNameOf(active.data)
    return project ? pickedUpCopy(project.name) : undefined
  },
  onDragOver: ({ active, over }) => {
    const project = projectNameOf(active.data)
    const at = over ? projectNameOf(over.data) : null
    return project && at
      ? projectPositionCopy(project.name, at.position, at.total)
      : undefined
  },
  onDragEnd: ({ active, over }) => {
    const project = projectNameOf(active.data)
    const at = over ? projectNameOf(over.data) : null
    return project && at
      ? projectMovedCopy(project.name, at.position, at.total)
      : undefined
  },
  onDragCancel: ({ active }) => {
    const project = projectNameOf(active.data)
    return project ? notMovedCopy(project.name) : undefined
  },
}
