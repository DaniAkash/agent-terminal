import { Smartphone } from 'lucide-react'
import { STATUS_BAR_BUTTON } from '@/components/StatusBar/status-bar.constants'
import { openCompanionDialog } from './companion.data'

/**
 * StatusBar entry point to the Companion dialog. Sits next to
 * <ThemeToggle> in StatusBarLeft. Styling mirrors ThemeToggle's
 * ghost-sm button shape so both controls line up visually without
 * pulling in a shared layout wrapper.
 */
export function CompanionButton() {
  return (
    <button
      type="button"
      onClick={() => {
        void openCompanionDialog()
      }}
      className={STATUS_BAR_BUTTON}
      aria-label="Companion pairing"
      title="Pair a mobile device"
    >
      <Smartphone
        size={12}
        strokeWidth={1.5}
        aria-hidden="true"
        className="shrink-0"
      />
    </button>
  )
}
