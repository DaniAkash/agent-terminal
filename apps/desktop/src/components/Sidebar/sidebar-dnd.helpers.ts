import {
  type ClientRect,
  type Collision,
  type CollisionDetection,
  closestCenter,
  type DroppableContainer,
  type Modifier,
  pointerWithin,
} from '@dnd-kit/core'
import { $projects } from '@/modules/stores/$projects'
import type { DragItem } from '@/modules/tab-move/drop-target.helpers'
import {
  makeTabKey,
  placeOfRuntimeKey,
} from '@/screens/workspace/workspace.helpers'
import type { Project } from '@/screens/workspace/workspace.types'

// Project and tab ids share one drag and drop context, and a tab id is only
// unique within its project, so every id carries its kind and place.
export const projectDndId = (projectId: string) => `project:${projectId}`
export const intoDndId = (projectId: string) => `into:${projectId}`
export const tabDndId = (projectId: string, tabId: string) =>
  `tab:${makeTabKey(projectId, tabId)}`

export function dragItemOf(
  data: { current?: Record<string, unknown> } | undefined,
): DragItem | null {
  return (data?.current as DragItem | undefined) ?? null
}

/**
 * A tab dropped by pointer lands only on what is under the pointer, so empty
 * space reads as an invalid drop. A keyboard drag has no pointer and lands on
 * the nearest target. Projects keep the forgiving nearest-row behaviour they
 * have always had.
 */
export const sidebarCollisions: CollisionDetection = (args) => {
  const item = dragItemOf(args.active.data)
  if (item?.type === 'tab' && args.pointerCoordinates) {
    return pointerWithin(args)
  }
  return closestCenter(args)
}

/**
 * What the drag is over as of this move. dnd-kit hands onDragMove the `over`
 * from the render before, which a pointer drag never notices, but a keyboard
 * drag moves once per key, so its drop target ran a key behind and the first
 * arrow after a lift did nothing. These collisions are this move's own, and
 * their first entry is what dnd-kit makes `over` on the next render.
 */
export function overOf(
  collisions: Collision[] | null,
): { item: DragItem | null; rect: ClientRect } | null {
  const container = collisions?.[0]?.data?.droppableContainer as
    | DroppableContainer
    | undefined
  const rect = container?.rect.current
  if (!container || !rect) return null
  return { item: dragItemOf(container.data), rect }
}

/** Clears the 8px insertion ring on a row's lower edge. */
const BELOW_POINTER_PX = 12
const BELOW_ROW_PX = 4

/**
 * The drag ghost hangs just below the pointer, or below the row a keyboard
 * drag is on, so the insertion line and "Move here" on the row under it stay
 * visible. Only the drawing moves; drop targets still follow the pointer.
 */
export const ghostBelowTarget: Modifier = ({
  activatorEvent,
  draggingNodeRect,
  transform,
}) => {
  if (!draggingNodeRect) return transform
  const shift =
    activatorEvent && 'clientY' in activatorEvent
      ? (activatorEvent as PointerEvent).clientY -
        draggingNodeRect.top +
        BELOW_POINTER_PX
      : draggingNodeRect.height + BELOW_ROW_PX
  return { ...transform, y: transform.y + shift }
}

export type MoveFocusTarget =
  | { kind: 'tab'; runtimeKey: string }
  | { kind: 'project'; projectId: string }

/**
 * Where keyboard focus goes after a tab moves: its own row, unless its new
 * project stayed collapsed, where the row is mounted but clipped out of
 * sight, so the project row takes focus instead.
 */
export function moveFocusTarget(
  projects: readonly Project[],
  runtimeKey: string,
): MoveFocusTarget | null {
  const place = placeOfRuntimeKey(projects, runtimeKey)
  if (!place) return null
  const project = projects.find((p) => p.id === place.projectId)
  return project?.isExpanded === false
    ? { kind: 'project', projectId: place.projectId }
    : { kind: 'tab', runtimeKey }
}

/**
 * Put keyboard focus back after a keyboard move. The row is drawn again in
 * its new project, as a new element, on the next frames.
 */
export function focusMovedTab(runtimeKey: string): void {
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      const target = moveFocusTarget($projects.get(), runtimeKey)
      if (!target) return
      const selector =
        target.kind === 'tab'
          ? `[data-tab-key="${CSS.escape(target.runtimeKey)}"]`
          : `[data-project-id="${CSS.escape(target.projectId)}"]`
      document.querySelector<HTMLElement>(selector)?.focus()
    }),
  )
}
