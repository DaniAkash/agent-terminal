import {
  type CollisionDetection,
  closestCenter,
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
