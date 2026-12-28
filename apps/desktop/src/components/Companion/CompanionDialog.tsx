import { useStore } from '@nanostores/react'
import { Smartphone, Tablet, XCircle } from 'lucide-react'
import { QRCodeSVG } from 'qrcode.react'
import { useEffect, useState } from 'react'
import { ConfirmDialog } from '@/components/ConfirmDialog/ConfirmDialog'
import { DIALOG_WIDTH } from '@/components/DialogFrame/dialog-frame.constants'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { SELECTABLE_TEXT } from '@/lib/selectable'
import { cn } from '@/lib/utils'
import { presenceOfDevice } from '@/modules/mobile-activity/mobile-activity.helpers'
import { $companion } from '@/modules/stores/$companion'
import { $activeMobileTabs } from '@/modules/stores/$mobileActivity'
import {
  $pairingApproval,
  $pairingNotice,
} from '@/modules/stores/$pairingApproval'
import { $projects } from '@/modules/stores/$projects'
import { $tabMeta } from '@/modules/stores/$tabMeta'
import {
  placeOfRuntimeKey,
  resolveTabLabel,
} from '@/screens/workspace/workspace.helpers'
import {
  approvalCopy,
  devicePresenceCopy,
  revokeCopy,
  revokeErrorCopy,
  tailscaleBadgeCopy,
} from './companion.copy'
import {
  closeCompanionDialog,
  listenForPairingComplete,
  revokeDevice,
} from './companion.data'
import { addressLine, deviceLine, isCgnatIpv4 } from './companion.helpers'
import type { PairedDevice } from './companion.types'
import { PendingApprovalView } from './PendingApprovalView'

/**
 * Two-part Companion dialog: pairing QR on top, paired devices list
 * below. Opens via `CompanionButton`, driven by the `$companion`
 * nano-store. On mount subscribes to the `pairing:complete` Tauri
 * event so a successful mobile pair immediately refreshes both the
 * displayed QR (with a fresh pairing token so the user can pair a
 * second device) and the devices list.
 */
export function CompanionDialog() {
  const { open, payload, devices, error, loading } = useStore($companion)
  const pending = useStore($pairingApproval)
  const notice = useStore($pairingNotice)
  const approval = pending ? approvalCopy(pending.deviceName) : null
  const [confirmRevokeId, setConfirmRevokeId] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    let cancelled = false
    let unlisten: (() => void) | undefined
    // Race window: `listenForPairingComplete()` resolves
    // asynchronously with the unlisten fn. If the dialog closes
    // before that resolves, the previous cleanup runs while
    // `unlisten` is still undefined, and the listener registers
    // later with no way to remove it: one leaked subscription per
    // fast open/close cycle. The `cancelled` flag closes the gap:
    // cleanup flips it, and either the pending .then() disposes the
    // listener immediately on arrival OR the cleanup calls the
    // now-set `unlisten`.
    void listenForPairingComplete().then((fn) => {
      if (cancelled) {
        fn()
      } else {
        unlisten = fn
      }
    })
    return () => {
      cancelled = true
      unlisten?.()
    }
  }, [open])

  async function onRevokeConfirmed() {
    const target = confirmRevokeId
    setConfirmRevokeId(null)
    if (target === null) return
    try {
      await revokeDevice(target)
      // A stale message from an earlier action should not linger.
      $companion.setKey('error', null)
    } catch (e) {
      // Inline, so a failed revoke is visible rather than the confirm
      // simply disappearing.
      $companion.setKey('error', revokeErrorCopy(e))
    }
  }

  const confirmTarget =
    confirmRevokeId !== null
      ? devices.find((d) => d.id === confirmRevokeId)
      : undefined
  const revoke = revokeCopy(confirmTarget?.device_name)

  return (
    <>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!next) {
            void closeCompanionDialog()
          }
        }}
      >
        <DialogContent className={DIALOG_WIDTH.wide}>
          <DialogHeader>
            <DialogTitle>
              {approval?.title ?? 'Pair a mobile device'}
            </DialogTitle>
            <DialogDescription>
              {approval?.description ??
                'Open Agent Terminal on your phone and scan this code. Check that the fingerprint matches on both screens before you confirm.'}
            </DialogDescription>
          </DialogHeader>

          {notice && (
            <p
              className={cn(
                'text-fg-2 text-label border-border/60 rounded-md border px-3 py-2',
                SELECTABLE_TEXT,
              )}
            >
              {notice}
            </p>
          )}

          {pending ? (
            <PendingApprovalView pending={pending} />
          ) : (
            <PairingSection payload={payload} error={error} loading={loading} />
          )}

          <div className="border-border/60 min-w-0 border-t pt-3">
            <div className="mb-2 flex items-center justify-between">
              <h3 className="text-fg-3 text-caption font-medium">
                Paired devices
              </h3>
              <span className="text-muted-foreground text-caption">
                {devices.length}
              </span>
            </div>
            <DevicesList
              devices={devices}
              onRevoke={(id) => setConfirmRevokeId(id)}
            />
          </div>

          <DialogFooter>
            <Button
              variant="secondary"
              onClick={() => {
                void closeCompanionDialog()
              }}
            >
              Done
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={confirmTarget !== undefined}
        onOpenChange={(next) => {
          if (!next) setConfirmRevokeId(null)
        }}
        title={revoke.title}
        description={revoke.description}
        cancelLabel={revoke.cancel}
        onCancel={() => setConfirmRevokeId(null)}
        confirmLabel={revoke.confirm}
        destructive
        onConfirm={() => void onRevokeConfirmed()}
      />
    </>
  )
}

interface PairingSectionProps {
  payload: ReturnType<typeof useStore<typeof $companion>>['payload']
  error: string | null
  loading: boolean
}

function PairingSection({ payload, error, loading }: PairingSectionProps) {
  if (error) {
    return (
      <div className="border-destructive/40 bg-destructive/10 text-destructive text-label flex flex-col items-center gap-2 rounded-md border p-4 text-center">
        <XCircle size={20} aria-hidden="true" />
        <span className={SELECTABLE_TEXT}>{error}</span>
      </div>
    )
  }
  if (loading || payload === null) {
    return (
      <div className="text-muted-foreground text-label flex h-[240px] items-center justify-center">
        Preparing pairing…
      </div>
    )
  }
  const qrValue = JSON.stringify(payload)
  const isTailscaleActive =
    Boolean(payload.tailscale_host) || payload.ips.some(isCgnatIpv4)
  const badge = tailscaleBadgeCopy(payload.tailscale_host)

  return (
    <div className="flex flex-col items-center gap-3">
      <div className="border-border/60 rounded-md border bg-white p-3">
        <QRCodeSVG value={qrValue} size={192} level="M" />
      </div>
      {isTailscaleActive && (
        <div className="bg-status-running/10 text-status-running-text text-caption flex items-center gap-1.5 rounded-full px-2.5 py-0.5 font-medium">
          <span className="bg-status-running size-1.5 rounded-full" />
          <span>{badge.label}</span>
          {badge.host && (
            <span className={cn('text-fg-3 font-normal', SELECTABLE_TEXT)}>
              {badge.host}
            </span>
          )}
        </div>
      )}
      <div className="w-full space-y-1 text-center">
        <div className="text-muted-foreground text-caption">Fingerprint</div>
        <Fingerprint value={payload.fingerprint} />
      </div>
    </div>
  )
}

interface DevicesListProps {
  devices: PairedDevice[]
  onRevoke: (id: string) => void
}

function DevicesList({ devices, onRevoke }: DevicesListProps) {
  if (devices.length === 0) {
    return (
      <div className="border-border/40 flex flex-col gap-0.5 rounded-md border border-dashed px-3 py-4">
        <p className="text-fg-2 text-label">No paired devices</p>
        <p className="text-fg-3 text-caption">
          Scan the code above from your phone to add one.
        </p>
      </div>
    )
  }
  return (
    <ul className="space-y-1">
      {devices.map((d) => (
        <DeviceRow key={d.id} device={d} onRevoke={onRevoke} />
      ))}
    </ul>
  )
}

interface DeviceRowProps {
  device: PairedDevice
  onRevoke: (id: string) => void
}

function DeviceRow({ device, onRevoke }: DeviceRowProps) {
  const Icon = device.platform === 'android' ? Tablet : Smartphone
  const address = addressLine(device.last_ip)
  const presence = presenceOfDevice(useStore($activeMobileTabs), device.id)
  const projects = useStore($projects)
  const tabMeta = useStore($tabMeta)
  const presenceLine = presence
    ? devicePresenceCopy(
        presence.dev.status,
        tabLabelAt(projects, tabMeta, presence.runtimeKey),
      )
    : null
  return (
    <li className="hover:bg-hover flex items-center gap-3 rounded-sm px-2 py-2">
      <Icon size={18} className="text-muted-foreground shrink-0" />
      <div className="min-w-0 flex-1">
        <div className="text-label truncate font-medium">
          {device.device_name}
        </div>
        <div className="text-muted-foreground text-caption truncate">
          {deviceLine(device.platform, device.model)}
        </div>
        {address && (
          <div className="text-muted-foreground text-caption truncate">
            {address}
          </div>
        )}
        <div className="text-muted-foreground text-caption truncate">
          {presenceLine
            ? `${presenceLine} · Paired ${relativeTime(device.paired_at)}`
            : `Paired ${relativeTime(device.paired_at)} · Last seen ${relativeTime(
                device.last_seen,
              )}`}
        </div>
      </div>
      <Button
        variant="ghost"
        size="sm"
        className="text-destructive/80 hover:text-destructive text-caption"
        onClick={() => onRevoke(device.id)}
      >
        Revoke
      </Button>
    </li>
  )
}

/**
 * Fingerprint block matching the Android pair screen's layout: eight
 * 4-pair blocks laid out in a wrapping flex row. On the desktop's
 * `max-w-md` dialog this settles into two rows of four (matching the
 * mobile side) at `text-label` monospace; on narrower screens flex-wrap
 * folds it to more rows of two rather than truncating.
 *
 * `whitespace-nowrap` on each span keeps a single block atomic (the
 * colons within are never split), and `tabular-nums` fixes the digit
 * widths so vertical scanning against the phone lines up column by
 * column.
 */
function Fingerprint({ value }: { value: string }) {
  const pairs = value.split(':')
  const blocks: string[] = []
  for (let i = 0; i < pairs.length; i += 4) {
    blocks.push(pairs.slice(i, i + 4).join(':'))
  }
  return (
    <output
      className={cn(
        'text-foreground/90 text-mono-label mx-auto block max-w-full font-mono tabular-nums',
        SELECTABLE_TEXT,
      )}
    >
      <div className="flex flex-wrap justify-center gap-x-3 gap-y-1">
        {blocks.map((block) => (
          <span key={block} className="whitespace-nowrap">
            {block}
          </span>
        ))}
      </div>
    </output>
  )
}

/**
 * Compact "5m ago" / "3d ago" formatter. Doesn't need i18n polish for
 * the desktop-side Companion dialog; the paired-at + last-seen fields
 * are advisory.
 */
function relativeTime(unixSeconds: number): string {
  const nowSec = Math.floor(Date.now() / 1000)
  const delta = Math.max(0, nowSec - unixSeconds)
  if (delta < 60) return 'just now'
  if (delta < 3600) return `${Math.floor(delta / 60)}m ago`
  if (delta < 86_400) return `${Math.floor(delta / 3600)}h ago`
  return `${Math.floor(delta / 86_400)}d ago`
}

/** The label of the tab whose terminal runs under `runtimeKey`, if it still exists. */
function tabLabelAt(
  projects: ReturnType<typeof $projects.get>,
  tabMeta: ReturnType<typeof $tabMeta.get>,
  runtimeKey: string,
): string | null {
  const place = placeOfRuntimeKey(projects, runtimeKey)
  if (!place) return null
  const tab = projects
    .find((p) => p.id === place.projectId)
    ?.tabs.find((t) => t.id === place.tabId)
  return tab ? resolveTabLabel(tab, tabMeta[runtimeKey]?.cwd) : null
}
