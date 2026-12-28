import { isMac } from '@/modules/platform'
import {
  isSelectAll,
  selectAllOwner,
} from '@/modules/select-all/select-all.helpers'

// Without this, ⌘A outside a field or the terminal runs the Edit menu's Select
// All and highlights every selectable run in the window at once. The
// workspace ⌘A hotkey reads the same owner, so it stays quiet here too.
export function installSelectAllGuard(): () => void {
  const onKeyDown = (e: KeyboardEvent) => {
    if (!isSelectAll(e, isMac)) return
    if (selectAllOwner(e.target, document.activeElement) !== null) return
    e.preventDefault()
  }
  document.addEventListener('keydown', onKeyDown, { capture: true })
  return () =>
    document.removeEventListener('keydown', onKeyDown, { capture: true })
}
