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
