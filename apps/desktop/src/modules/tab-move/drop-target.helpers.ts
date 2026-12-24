import type { Project } from '@/screens/workspace/workspace.types'

/** What a sidebar row is to the drag and drop context. */
export type DragItem =
  | { type: 'project'; projectId: string }
  | { type: 'tab'; projectId: string; tabId: string }
  /** A project row as somewhere to drop a tab. */
  | { type: 'into'; projectId: string }

/** Where a dragged tab would land, as the sidebar draws it. */
export type DropTarget =
  /** An insertion line on one edge of a tab row. */
  | { kind: 'line'; projectId: string; tabId: string; edge: 'before' | 'after' }
  /** A project row: appended to that project. */
  | { kind: 'project'; projectId: string }
  /** Back where it was: nothing to draw, nothing to do. */
  | { kind: 'stay' }

/**
 * Which half of the row under the drag the dragged row's middle is in, or
 * `at` when the two line up, which is how a keyboard drag lands on a row.
 */
export type Edge = 'before' | 'after' | 'at'

const ALIGNED_PX = 2

export function edgeOf(draggedMiddle: number, overMiddle: number): Edge {
  if (draggedMiddle < overMiddle - ALIGNED_PX) return 'before'
  if (draggedMiddle > overMiddle + ALIGNED_PX) return 'after'
  return 'at'
}

type Dragged = { projectId: string; tabId: string }

function indexIn(
  projects: readonly Project[],
  projectId: string,
  tabId: string,
) {
  const project = projects.find((p) => p.id === projectId)
  return project ? project.tabs.findIndex((t) => t.id === tabId) : -1
}

/**
 * Where the dragged tab would go with `over` under it. Null is a drop that
 * would do nothing because nothing under the pointer can take a tab.
 */
export function dropTargetFor(
  projects: readonly Project[],
  dragged: Dragged,
  over: DragItem | null,
  edge: Edge,
): DropTarget | null {
  if (!over || over.type === 'project') return null
  if (over.type === 'into') {
    return over.projectId === dragged.projectId
      ? { kind: 'stay' }
      : { kind: 'project', projectId: over.projectId }
  }
  if (over.projectId !== dragged.projectId) {
    return {
      kind: 'line',
      projectId: over.projectId,
      tabId: over.tabId,
      edge: edge === 'after' ? 'after' : 'before',
    }
  }
  if (over.tabId === dragged.tabId) return { kind: 'stay' }
  const from = indexIn(projects, dragged.projectId, dragged.tabId)
  const at = indexIn(projects, over.projectId, over.tabId)
  // Lined up on a row means taking its slot, so the line goes on the side
  // the tab is coming from.
  const side = edge === 'at' ? (at > from ? 'after' : 'before') : edge
  const target: DropTarget = {
    kind: 'line',
    projectId: over.projectId,
    tabId: over.tabId,
    edge: side,
  }
  return landingFor(projects, dragged, target) ? target : { kind: 'stay' }
}

export type Landing = {
  toProjectId: string
  /** Index in the destination's list; for a reorder, the index it ends at. */
  toIndex: number
  /** 1-based position the tab ends at, and how many tabs the project has. */
  position: number
  total: number
}

/** The move a drop target means, or null when it means none. */
export function landingFor(
  projects: readonly Project[],
  dragged: Dragged,
  target: DropTarget | null,
): Landing | null {
  if (!target || target.kind === 'stay') return null
  const destination = projects.find((p) => p.id === target.projectId)
  if (!destination) return null
  if (target.kind === 'project') {
    const total = destination.tabs.length + 1
    return {
      toProjectId: destination.id,
      toIndex: destination.tabs.length,
      position: total,
      total,
    }
  }
  const at = destination.tabs.findIndex((t) => t.id === target.tabId)
  if (at < 0) return null
  const slot = target.edge === 'after' ? at + 1 : at
  if (destination.id !== dragged.projectId) {
    return {
      toProjectId: destination.id,
      toIndex: slot,
      position: slot + 1,
      total: destination.tabs.length + 1,
    }
  }
  const from = indexIn(projects, dragged.projectId, dragged.tabId)
  const toIndex = slot > from ? slot - 1 : slot
  if (from < 0 || toIndex === from) return null
  return {
    toProjectId: destination.id,
    toIndex,
    position: toIndex + 1,
    total: destination.tabs.length,
  }
}
