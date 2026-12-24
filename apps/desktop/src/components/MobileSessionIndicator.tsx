import { Smartphone } from 'lucide-react'
import {
  phoneIndicatorLabelCopy,
  presenceStatusCopy,
} from '@/components/Companion/companion.copy'
import {
  deviceLine,
  routeOfAddress,
} from '@/components/Companion/companion.helpers'
import { Hint } from '@/components/Hint'
import { cn } from '@/lib/utils'
import type { MobileSubscriberInfo } from '@/modules/mobile-activity/mobile-activity.types'

/**
 * A small phone mark on a tab or collapsed project row while a paired phone
 * is on it. The hint names each phone, its status and its route; the full
 * address stays in the Companion dialog.
 */
export function MobileSessionIndicator({
  devices,
}: {
  devices: MobileSubscriberInfo[]
}) {
  if (devices.length === 0) return null
  const anyOnline = devices.some((d) => d.status === 'online')
  const label = phoneIndicatorLabelCopy(anyOnline)

  return (
    <Hint label={<PresenceHint devices={devices} />}>
      <span
        role="img"
        aria-label={label}
        data-preview-quiet
        className={cn(
          'relative inline-flex shrink-0 items-center',
          anyOnline ? 'text-fg-2' : 'text-fg-3',
        )}
      >
        <Smartphone size={11} aria-hidden="true" />
        <span
          className={cn(
            'border-sidebar absolute -right-0.5 -bottom-0.5 size-1.5 rounded-full border',
            anyOnline ? 'bg-status-running' : 'bg-status-idle',
          )}
        />
      </span>
    </Hint>
  )
}

function PresenceHint({ devices }: { devices: MobileSubscriberInfo[] }) {
  return (
    <span className="flex flex-col gap-1">
      {devices.map((dev) => {
        const route = routeOfAddress(dev.peer_ip)
        return (
          <span
            key={dev.device_id ?? dev.connection_id}
            className="flex flex-col"
          >
            <span className="font-medium">
              {`${dev.device_name} · ${presenceStatusCopy(dev.status)}`}
            </span>
            <span className="opacity-80">
              {[deviceLine(dev.platform, dev.model), route]
                .filter(Boolean)
                .join(' · ')}
            </span>
          </span>
        )
      })}
    </span>
  )
}
