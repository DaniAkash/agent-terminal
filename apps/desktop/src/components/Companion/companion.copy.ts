import type { DialogCopy } from '@/modules/work/interrupt.copy'

/** The confirmation before a paired device loses access. */
export function revokeCopy(deviceName: string | undefined): DialogCopy {
  return {
    title: `Revoke ${deviceName ?? 'this device'}?`,
    description:
      'The device disconnects now. To use it again, pair it with a new code.',
    cancel: 'Cancel',
    confirm: 'Revoke',
  }
}

/** Shown in the dialog when the revoke itself fails. */
export function revokeErrorCopy(cause: unknown): string {
  return `Couldn't revoke: ${cause instanceof Error ? cause.message : String(cause)}`
}

/** The pill under the pairing code when this desktop can also be reached over Tailscale. */
export function tailscaleBadgeCopy(host: string | null | undefined): {
  label: string
  host: string | null
} {
  return { label: 'Reachable over Tailscale', host: host ?? null }
}

/** The approval prompt shown when a phone asks to pair. */
export function approvalCopy(deviceName: string): {
  title: string
  description: string
  codeLabel: string
  olderPhones: string
  approve: string
  decline: string
} {
  return {
    title: `${deviceName} wants to pair`,
    description:
      'Approve only if this code matches the one on your phone. If it does not, decline.',
    codeLabel: 'Code',
    olderPhones:
      'Older versions of the phone app show no code. Approve those only if you just scanned this QR yourself.',
    approve: 'Approve',
    decline: 'Decline',
  }
}

/** Time left before an unanswered request is refused. */
export function approvalRemainingCopy(
  seconds: number,
  responding: boolean,
): string {
  return responding ? 'Finishing pairing…' : `${seconds}s left to answer`
}

/** Why a new code is showing after a request ended without pairing. */
export function approvalNoticeCopy(reason: string): string | null {
  switch (reason) {
    case 'contested':
      return 'Another device tried to use that code at the same moment, so neither was paired. Scan this new code.'
    case 'declined':
      return 'Request declined. This is a new code.'
    case 'timeout':
      return 'The request timed out. This is a new code.'
    case 'gone':
      return 'The phone stopped waiting. This is a new code.'
    default:
      return null
  }
}

/** Shown when the desktop could not deliver the answer. */
export function approvalErrorCopy(cause: unknown): string {
  return `Couldn't answer the request: ${cause instanceof Error ? cause.message : String(cause)}`
}

/** A phone's presence status, in the words the phone itself uses. */
export function presenceStatusCopy(status: 'online' | 'idle'): string {
  return status === 'online' ? 'Online' : 'Idle'
}

/** The paired-device row's presence line, for example "Online on api". */
export function devicePresenceCopy(
  status: 'online' | 'idle',
  tabLabel: string | null,
): string {
  if (status === 'idle') return 'Idle, no terminal open for a minute'
  return tabLabel ? `Online on ${tabLabel}` : 'Online'
}

/** The status bar companion button's hover hint. */
export function companionButtonHintCopy(
  devices: { device_name: string; status: 'online' | 'idle' }[],
): string {
  if (devices.length === 0) return 'Pair a mobile device'
  return devices
    .map(
      (d) => `${d.device_name}, ${presenceStatusCopy(d.status).toLowerCase()}`,
    )
    .join(' · ')
}

/** The accessible name of the phone indicator on a tab or project row. */
export function phoneIndicatorLabelCopy(anyOnline: boolean): string {
  return anyOnline ? 'A paired phone is on this' : 'A paired phone is idle here'
}
