import { useStore } from '@nanostores/react'
import { Smartphone } from 'lucide-react'
import { Hint } from '@/components/Hint'
import { STATUS_BAR_BUTTON } from '@/components/StatusBar/status-bar.constants'
import { cn } from '@/lib/utils'
import { allDevices } from '@/modules/mobile-activity/mobile-activity.helpers'
import { $activeMobileTabs } from '@/modules/stores/$mobileActivity'
import { companionButtonHintCopy } from './companion.copy'
import { openCompanionDialog } from './companion.data'

/**
 * Status bar entry point to the Companion pairing dialog. A dot marks a
 * paired phone that is on a terminal (running colour) or idle.
 */
export function CompanionButton() {
  const devices = allDevices(useStore($activeMobileTabs))
  const anyOnline = devices.some((d) => d.status === 'online')
  return (
    <Hint label={companionButtonHintCopy(devices)}>
      <button
        type="button"
        onClick={() => {
          void openCompanionDialog()
        }}
        className={STATUS_BAR_BUTTON}
        aria-label="Companion pairing"
      >
        <span className="relative inline-flex items-center">
          <Smartphone size={12} aria-hidden="true" className="shrink-0" />
          {devices.length > 0 && (
            <span
              className={cn(
                'border-status-bar absolute -right-0.5 -bottom-0.5 size-1.5 rounded-full border',
                anyOnline ? 'bg-status-running' : 'bg-status-idle',
              )}
            />
          )}
        </span>
      </button>
    </Hint>
  )
}
