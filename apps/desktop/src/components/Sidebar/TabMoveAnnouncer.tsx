import { useStore } from '@nanostores/react'
import { $tabMoveAnnouncement } from '@/modules/stores/$tabMoveAnnouncement'

/** The sidebar's polite live region for moving tabs, by drag or menu. */
export function TabMoveAnnouncer() {
  const said = useStore($tabMoveAnnouncement)
  return (
    <div
      role="status"
      aria-live="polite"
      aria-atomic="true"
      className="sr-only"
    >
      {said && <span key={said.n}>{said.text}</span>}
    </div>
  )
}
