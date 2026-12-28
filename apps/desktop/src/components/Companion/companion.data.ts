import { invoke } from '@tauri-apps/api/core'
import { listen, type UnlistenFn } from '@tauri-apps/api/event'
import { $companion } from '@/modules/stores/$companion'
import {
  $pairingApproval,
  $pairingNotice,
} from '@/modules/stores/$pairingApproval'
import { approvalErrorCopy, approvalNoticeCopy } from './companion.copy'
import type { PairedDevice, PairingQrPayload } from './companion.types'

/**
 * Open the Companion dialog. Mints a fresh pairing token via
 * `open_pairing_window`, refreshes the paired-devices list, and flips
 * the store's `open` flag. Fails gracefully into the `error` field so
 * the dialog can surface it inline (e.g. TLS disabled, WSS bind
 * failed at startup).
 */
export async function openCompanionDialog(): Promise<void> {
  $pairingNotice.set(null)
  $companion.setKey('open', true)
  $companion.setKey('loading', true)
  $companion.setKey('error', null)
  try {
    const [payload, devices] = await Promise.all([
      invoke<PairingQrPayload>('open_pairing_window'),
      invoke<PairedDevice[]>('list_paired_devices'),
    ])
    $companion.setKey('payload', payload)
    $companion.setKey('devices', devices)
  } catch (e) {
    $companion.setKey('error', String(e))
    $companion.setKey('payload', null)
  } finally {
    $companion.setKey('loading', false)
  }
}

/**
 * Close the Companion dialog and clear the pairing token server-side.
 * The desktop is safe if this call fails: the 5-minute TTL will
 * expire the token anyway. Best-effort.
 */
export async function closeCompanionDialog(): Promise<void> {
  $companion.setKey('open', false)
  $companion.setKey('payload', null)
  $pairingApproval.set(null)
  $pairingNotice.set(null)
  try {
    await invoke('close_pairing_window')
  } catch (_e) {}
}

/**
 * Refresh only the paired-devices list. Called on `pairing:complete`
 * events + after a successful Revoke.
 */
export async function refreshDevices(): Promise<void> {
  try {
    const devices = await invoke<PairedDevice[]>('list_paired_devices')
    $companion.setKey('devices', devices)
  } catch (_e) {}
}

/**
 * Revoke a paired device. Returns the number of active WSS sessions
 * the server force-closed as a result (0 if the device was offline).
 * Refreshes the local devices list on success.
 */
export async function revokeDevice(deviceId: string): Promise<number> {
  const closed = await invoke<number>('revoke_paired_device', {
    deviceId,
  })
  await refreshDevices()
  return closed
}

/**
 * Listen for the desktop-side `pairing:complete` event the server
 * emits after a successful pair. Refreshes both the QR payload
 * (mints a fresh pairing token so the dialog can immediately pair
 * another device) and the devices list.
 *
 * Returns the unlisten function; callers unregister on unmount.
 */
export async function listenForPairingComplete(): Promise<UnlistenFn> {
  return listen('pairing:complete', async () => {
    await refreshDevices()
    try {
      const payload = await invoke<PairingQrPayload>('open_pairing_window')
      $companion.setKey('payload', payload)
    } catch (_e) {}
  })
}

let reopening: Promise<void> | null = null

/**
 * Put a fresh pairing code on screen after a refused request ended the
 * old one. A contested request ends twice (once per phone), so calls
 * made while one is in flight share it rather than minting two codes
 * that could land out of order.
 */
function reopenPairingWindow(): Promise<void> {
  reopening ??= invoke<PairingQrPayload>('open_pairing_window')
    .then((payload) => {
      if ($companion.get().open) $companion.setKey('payload', payload)
    })
    .catch((e) => {
      $companion.setKey('error', String(e))
    })
    .finally(() => {
      reopening = null
    })
  return reopening
}

/**
 * Approve or decline the pending request. The prompt clears when the
 * server reports how the request ended (`pairing:approval_closed`), not
 * when this call returns, so every ending is handled in one place.
 */
export async function respondPairingApproval(
  requestId: string,
  approved: boolean,
): Promise<void> {
  const current = $pairingApproval.get()
  if (current?.requestId !== requestId || current.responding) return
  $pairingApproval.set({ ...current, responding: true })
  try {
    await invoke('respond_pairing_approval', { requestId, approved })
  } catch (e) {
    const now = $pairingApproval.get()
    if (now?.requestId === requestId) {
      $pairingApproval.set({ ...now, responding: false })
    }
    $pairingNotice.set(approvalErrorCopy(e))
  }
}

interface PairingRequestEventPayload {
  request_id: string
  code: string
  device_name: string
  platform: string
  model?: string | null
  peer_ip?: string
  timeout_ms?: number
}

interface PairingApprovalClosedPayload {
  request_id: string
  reason?: string
}

const DEFAULT_APPROVAL_TIMEOUT_MS = 60_000

let listenersInstalled = false

/** Install the app-lifetime pairing approval listeners. Idempotent. */
export function installPairingApprovalListener(): void {
  if (listenersInstalled) return
  listenersInstalled = true

  void listen<PairingRequestEventPayload>('pairing:request_approval', (e) => {
    const p = e.payload
    const timeoutMs = p.timeout_ms ?? DEFAULT_APPROVAL_TIMEOUT_MS
    $pairingNotice.set(null)
    $pairingApproval.set({
      requestId: p.request_id,
      code: p.code,
      deviceName: p.device_name,
      platform: p.platform,
      ...(p.model ? { model: p.model } : {}),
      ...(p.peer_ip ? { peerIp: p.peer_ip } : {}),
      timeoutMs,
      expiresAt: Date.now() + timeoutMs,
      responding: false,
    })
  })

  void listen<PairingApprovalClosedPayload>('pairing:approval_closed', (e) => {
    const { request_id, reason } = e.payload
    if ($pairingApproval.get()?.requestId === request_id) {
      $pairingApproval.set(null)
    }
    const notice = approvalNoticeCopy(reason ?? '')
    if (notice !== null && $companion.get().open) {
      $pairingNotice.set(notice)
      void reopenPairingWindow()
    }
  })
}
