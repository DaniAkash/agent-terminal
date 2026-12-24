import type { DragMoveEvent } from '@dnd-kit/core'
import {
  focusMovedTab,
  overOf,
  pointerY,
} from '@/components/Sidebar/sidebar-dnd.helpers'
import { $projects } from '@/modules/stores/$projects'
import { $sidebarDrag, type SidebarDrag } from '@/modules/stores/$sidebarDrag'
import { $tabMeta } from '@/modules/stores/$tabMeta'
import { announce } from '@/modules/stores/$tabMoveAnnouncement'
import {
  type DragItem,
  type DropTarget,
  dropTargetFor,
  edgeOf,
  landingFor,
} from '@/modules/tab-move/drop-target.helpers'
import {
  moveTabAndAnnounce,
  tabLabelOf,
  targetAnnouncement,
} from '@/modules/tab-move/move-announce'
import { notMovedCopy } from '@/modules/tab-move/tab-move.copy'

type TabDrag = Extract<SidebarDrag, { kind: 'tab' }>

/**
 * Follow a tab drag to where it would land and say so when that changes.
 * Returns what is under the drag, for opening a collapsed project under it.
 */
export function moveTabDrag(
  current: TabDrag,
  event: DragMoveEvent,
): DragItem | null {
  const over = overOf(event.collisions)
  const overItem = over?.item ?? null
  const y = dragY(event)
  const edge =
    y !== null && over ? edgeOf(y, over.rect.top + over.rect.height / 2) : 'at'
  const target = current.blocked
    ? null
    : dropTargetFor($projects.get(), current, overItem, edge)
  if (!sameTarget(current.target, target)) {
    $sidebarDrag.set({ ...current, target })
    if (!current.blocked) {
      const projects = $projects.get()
      announce(targetAnnouncement(projects, current, target, labelOf(current)))
    }
  }
  return overItem
}

export function finishTabDrag(finished: TabDrag, byKeyboard: boolean) {
  const landing = landingFor($projects.get(), finished, finished.target)
  const key = landing
    ? moveTabAndAnnounce(finished, landing.toProjectId, landing.toIndex)
    : null
  if (!key) {
    announce(notMovedCopy(labelOf(finished)))
    return
  }
  if (byKeyboard) focusMovedTab(key)
}

export function labelOf(tab: { projectId: string; tabId: string }): string {
  return tabLabelOf($projects.get(), $tabMeta.get(), tab)
}

/**
 * Where the drag is, vertically: the pointer for a pointer drag, which is
 * what the user is aiming with, and the middle of the lifted row for a
 * keyboard drag, which lines up with the row it moved onto.
 */
function dragY(event: DragMoveEvent): number | null {
  const y = pointerY(event)
  if (y !== null) return y
  const moved = event.active.rect.current.translated
  return moved ? moved.top + moved.height / 2 : null
}

function sameTarget(a: DropTarget | null, b: DropTarget | null): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}
