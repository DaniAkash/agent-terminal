import {
  type CollisionDetection,
  closestCenter,
  type Modifier,
  pointerWithin,
} from '@dnd-kit/core'
import type { DragItem } from '@/modules/tab-move/drop-target.helpers'
import { makeTabKey } from '@/screens/workspace/workspace.helpers'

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

/**
 * Put keyboard focus back on a tab's row after a keyboard move. The row is
 * drawn again in its new project, as a new element, on the next frames.
 */
export function focusTabRow(runtimeKey: string): void {
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      document
        .querySelector<HTMLElement>(
          `[data-tab-key="${CSS.escape(runtimeKey)}"]`,
        )
        ?.focus()
    }),
  )
}
