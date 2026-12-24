import { IPC } from '@/modules/ipc/commands'
import { isMac } from '@/modules/platform'
import { isDragRegionPress } from '@/modules/window-drag/window-drag.helpers'

function onMouseDown(event: MouseEvent) {
  if (event.button !== 0 || event.detail !== 1) return
  if (!isDragRegionPress(event.composedPath())) return
  // Tauri's own drag script would also call start_dragging, which macOS 27.2
  // refuses and older versions honour, moving the window twice. Double clicks
  // still reach it, so zoom on double click keeps working.
  event.preventDefault()
  event.stopImmediatePropagation()
  void IPC.armWindowDrag()
}

/** On macOS, drag regions move the window through the app's own drag. */
export function installWindowDrag(): () => void {
  if (!isMac) return () => {}
  window.addEventListener('mousedown', onMouseDown, { capture: true })
  return () =>
    window.removeEventListener('mousedown', onMouseDown, { capture: true })
}
