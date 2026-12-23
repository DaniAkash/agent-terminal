import { atom } from 'nanostores'
import type { DropTarget } from '@/modules/tab-move/drop-target.helpers'
import type { ProjectDropTarget } from '@/modules/tab-move/project-drop.helpers'

export type SidebarDrag =
  | {
      kind: 'project'
      projectId: string
      /** Where it would land now; null when it is off the project list. */
      target: ProjectDropTarget | null
    }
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

// The drag ghost hangs below the pointer, so the pointer is over whatever is
// under it, and the terminal's I-beam would show instead of the ghost's
// cursor. While a drop would be refused the whole document shows
// not-allowed, cleared as soon as the drag ends or finds a target.
const REFUSED_CURSOR = ['cursor-not-allowed!', '**:cursor-not-allowed!']

$sidebarDrag.listen((drag) => {
  if (typeof document === 'undefined') return
  const refused =
    drag !== null && (!drag.target || (drag.kind === 'tab' && drag.blocked))
  for (const name of REFUSED_CURSOR) {
    document.documentElement.classList.toggle(name, refused)
  }
})
