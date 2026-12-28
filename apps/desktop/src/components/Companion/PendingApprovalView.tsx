import { Check, Smartphone, Tablet, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { SELECTABLE_TEXT } from '@/lib/selectable'
import { cn } from '@/lib/utils'
import type { PendingPairingApproval } from '@/modules/stores/$pairingApproval'
import { approvalCopy, approvalRemainingCopy } from './companion.copy'
import { respondPairingApproval } from './companion.data'
import { addressLine, deviceLine } from './companion.helpers'

/** The approval prompt shown in the Companion dialog while a phone asks to pair. */
export function PendingApprovalView({
  pending,
}: {
  pending: PendingPairingApproval
}) {
  // A ticking clock is an external source; the countdown re-renders from it.
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const interval = window.setInterval(() => setNow(Date.now()), 250)
    return () => window.clearInterval(interval)
  }, [])

  const copy = approvalCopy(pending.deviceName)
  const remainingMs = Math.max(0, pending.expiresAt - now)
  const pct = Math.min(100, (remainingMs / pending.timeoutMs) * 100)
  const isTablet = /ipad|tablet/i.test(
    `${pending.platform} ${pending.model ?? ''}`,
  )
  const DeviceIcon = isTablet ? Tablet : Smartphone
  const address = addressLine(pending.peerIp)

  return (
    <div className="flex flex-col gap-4">
      <div className="border-border/60 flex flex-col items-center gap-1 rounded-md border px-4 py-3">
        <span className="text-fg-3 text-caption">{copy.codeLabel}</span>
        <span
          className={cn(
            'text-fg-1 text-display font-mono tracking-[0.2em]',
            SELECTABLE_TEXT,
          )}
        >
          {pending.code}
        </span>
      </div>

      <div className="flex items-start gap-3">
        <div className="bg-selected text-fg-2 flex size-8 shrink-0 items-center justify-center rounded-md">
          <DeviceIcon className="size-4" aria-hidden="true" />
        </div>
        <div className="min-w-0 space-y-0.5">
          <div className="text-fg-1 text-body truncate font-medium">
            {pending.deviceName}
          </div>
          <div className="text-fg-3 text-caption truncate">
            {deviceLine(pending.platform, pending.model)}
          </div>
          {address && (
            <div className="text-fg-3 text-caption truncate">{address}</div>
          )}
        </div>
      </div>

      <p className="text-fg-3 text-caption">{copy.olderPhones}</p>

      <div className="space-y-1.5">
        <div className="bg-selected h-1 w-full overflow-hidden rounded-full">
          <div
            className="bg-primary h-full transition-[width] duration-200 ease-linear motion-reduce:transition-none"
            style={{ width: `${pct}%` }}
          />
        </div>
        <div className="text-fg-3 text-caption">
          {approvalRemainingCopy(
            Math.ceil(remainingMs / 1000),
            pending.responding,
          )}
        </div>
      </div>

      <div className="flex items-center justify-end gap-2">
        <Button
          variant="secondary"
          disabled={pending.responding}
          onClick={() => void respondPairingApproval(pending.requestId, false)}
        >
          <X className="size-4" aria-hidden="true" />
          {copy.decline}
        </Button>
        <Button
          disabled={pending.responding}
          onClick={() => void respondPairingApproval(pending.requestId, true)}
        >
          <Check className="size-4" aria-hidden="true" />
          {copy.approve}
        </Button>
      </div>
    </div>
  )
}
