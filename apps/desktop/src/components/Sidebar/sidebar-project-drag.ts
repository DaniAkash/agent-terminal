import type { DragMoveEvent } from '@dnd-kit/core'
import {
  focusProjectRow,
  overOf,
  pointerY,
} from '@/components/Sidebar/sidebar-dnd.helpers'
import { ROW_HEIGHT } from '@/constants/layout'
import { $projects, reorderProjects } from '@/modules/stores/$projects'
import { $sidebarDrag, type SidebarDrag } from '@/modules/stores/$sidebarDrag'
import { announce } from '@/modules/stores/$tabMoveAnnouncement'
import {
  projectDropAnnouncement,
  projectTargetAnnouncement,
} from '@/modules/tab-move/project-announce'
import {
  type ProjectDropTarget,
  projectDropTargetFor,
  projectEdgeOf,
  projectLandingFor,
} from '@/modules/tab-move/project-drop.helpers'

type ProjectDrag = Extract<SidebarDrag, { kind: 'project' }>

export function moveProjectDrag(current: ProjectDrag, event: DragMoveEvent) {
  const over = overOf(event.collisions)
  const overId = over?.item?.type === 'project' ? over.item.projectId : null
  const y = pointerY(event)
  // A keyboard drag moves onto a project and takes its slot; a pointer drag
  // aims with the pointer, on one side of a project's header.
  const edge =
    y !== null && over ? projectEdgeOf(y, over.rect.top, ROW_HEIGHT) : 'at'
  const projects = $projects.get()
  const target = projectDropTargetFor(projects, current.projectId, overId, edge)
  if (sameProjectTarget(current.target, target)) return
  $sidebarDrag.set({ ...current, target })
  announce(projectTargetAnnouncement(projects, current.projectId, target))
}

export function finishProjectDrag(finished: ProjectDrag, byKeyboard: boolean) {
  const projects = $projects.get()
  const landing = projectLandingFor(
    projects,
    finished.projectId,
    finished.target,
  )
  announce(
    projectDropAnnouncement(projects, finished.projectId, finished.target),
  )
  if (landing) reorderProjects(landing.fromIndex, landing.toIndex)
  if (byKeyboard) focusProjectRow(finished.projectId)
}

export function projectNameOf(projectId: string): string {
  return $projects.get().find((p) => p.id === projectId)?.name ?? projectId
}

function sameProjectTarget(
  a: ProjectDropTarget | null,
  b: ProjectDropTarget | null,
): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}
