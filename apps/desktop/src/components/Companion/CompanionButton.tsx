import { Smartphone } from 'lucide-react'
import { Hint } from '@/components/Hint'
import { STATUS_BAR_BUTTON } from '@/components/StatusBar/status-bar.constants'
import { openCompanionDialog } from './companion.data'

/** Status bar entry point to the Companion pairing dialog. */
export function CompanionButton() {
  return (
    <Hint label="Pair a mobile device">
      <button
        type="button"
        onClick={() => {
          void openCompanionDialog()
        }}
        className={STATUS_BAR_BUTTON}
        aria-label="Companion pairing"
      >
        <Smartphone size={12} aria-hidden="true" className="shrink-0" />
      </button>
    </Hint>
  )
}
