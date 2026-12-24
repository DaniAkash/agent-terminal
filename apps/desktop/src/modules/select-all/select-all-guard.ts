import { isMac } from '@/modules/platform'
import {
  isSelectAll,
  ownsSelectAll,
} from '@/modules/select-all/select-all.helpers'

// Without this, ⌘A outside a field or the terminal runs the Edit menu's Select
// All and highlights every selectable run in the window at once.
export function installSelectAllGuard(): () => void {
  const onKeyDown = (e: KeyboardEvent) => {
    if (!isSelectAll(e, isMac)) return
    if (ownsSelectAll(e.target) || ownsSelectAll(document.activeElement)) return
    e.preventDefault()
  }
  document.addEventListener('keydown', onKeyDown, { capture: true })
  return () =>
    document.removeEventListener('keydown', onKeyDown, { capture: true })
}
