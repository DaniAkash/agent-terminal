import type { Edge } from '@/modules/tab-move/drop-target.helpers'
import type { Project } from '@/screens/workspace/workspace.types'

/** Where a dragged project would land, as the sidebar draws it. */
export type ProjectDropTarget =
  /** An insertion line before a project's header or after its last row. */
  | { kind: 'line'; projectId: string; edge: 'before' | 'after' }
  /** Back where it was: nothing to draw, nothing to do. */
  | { kind: 'stay' }

export type ProjectLanding = {
  fromIndex: number
  /** The index it ends at in the reordered list. */
  toIndex: number
  /** 1-based position it ends at, and how many projects there are. */
  position: number
  total: number
}

/**
 * Which side of a project a pointer is on. The top half of its header row
 * means before it; the lower half, and any of its tab rows, mean after it.
 */
export function projectEdgeOf(
  pointerY: number,
  projectTop: number,
  rowHeight: number,
): 'before' | 'after' {
  return pointerY < projectTop + rowHeight / 2 ? 'before' : 'after'
}

/**
 * Where the dragged project would go with project `overId` under it. Null
 * is a drop that would do nothing because nothing under it is a project.
 */
export function projectDropTargetFor(
  projects: readonly Project[],
  draggedId: string,
  overId: string | null,
  edge: Edge,
): ProjectDropTarget | null {
  if (!overId) return null
  if (overId === draggedId) return { kind: 'stay' }
  const from = projects.findIndex((p) => p.id === draggedId)
  const at = projects.findIndex((p) => p.id === overId)
  if (from < 0 || at < 0) return null
  // Lined up on a project means taking its slot, so the line goes on the
  // side the project is coming from.
  const side = edge === 'at' ? (at > from ? 'after' : 'before') : edge
  const target: ProjectDropTarget = {
    kind: 'line',
    projectId: overId,
    edge: side,
  }
  return projectLandingFor(projects, draggedId, target)
    ? target
    : { kind: 'stay' }
}

/** The reorder a drop target means, or null when it means none. */
export function projectLandingFor(
  projects: readonly Project[],
  draggedId: string,
  target: ProjectDropTarget | null,
): ProjectLanding | null {
  if (!target || target.kind === 'stay') return null
  const from = projects.findIndex((p) => p.id === draggedId)
  const at = projects.findIndex((p) => p.id === target.projectId)
  if (from < 0 || at < 0) return null
  const slot = target.edge === 'after' ? at + 1 : at
  const toIndex = slot > from ? slot - 1 : slot
  if (toIndex === from) return null
  return {
    fromIndex: from,
    toIndex,
    position: toIndex + 1,
    total: projects.length,
  }
}
