import { atom } from 'nanostores'

export interface PendingPairingApproval {
  requestId: string
  /** Shown on the phone too, so the person approving can match the two. */
  code: string
  deviceName: string
  platform: string
  model?: string
  /** Address the request came from. */
  peerIp?: string
  timeoutMs: number
  expiresAt: number
  responding: boolean
}

/** The pairing request currently awaiting a desktop decision, if any. */
export const $pairingApproval = atom<PendingPairingApproval | null>(null)

/** How the last request ended, when that put a new code on screen. */
export const $pairingNotice = atom<string | null>(null)
