import { atom } from 'nanostores'
import type { DropTarget } from '@/modules/tab-move/drop-target.helpers'

export type SidebarDrag =
  | { kind: 'project'; projectId: string }
  | {
      kind: 'tab'
      projectId: string
      tabId: string
      /** Its terminal is still opening, so it cannot go anywhere yet. */
      blocked: boolean
      /** Where it would land now; null when nothing under it takes a tab. */
      target: DropTarget | null
    }

/**
 * The sidebar drag in progress, or null. A store rather than dnd-kit's own
 * context so a row redraws when the drop target changes, not on every
 * pointer move.
 */
export const $sidebarDrag = atom<SidebarDrag | null>(null)
