import Constants from 'expo-constants'
import { Platform } from 'react-native'
import type { DeviceRecord } from '@/modules/stores/$devices'
import { saveDeviceToSecureStore } from '@/modules/stores/$devices'
import { clearRevocation } from '@/modules/stores/$revocation'
import { PinnedWebSocket } from '../../../modules/pinned-websocket'
import {
  type DeviceMeta,
  type PairingReply,
  runPairingExchange,
} from './pair.exchange'
import {
  buildPairingAttemptUrls,
  pairingRefusal,
  pairingUrlHost,
} from './pair.helpers'
import type { PairingQrPayload } from './pair.types'

/**
 * Complete the pairing handshake against a desktop identified by the
 * scanned QR payload. Opens a `wss://` connection using the
 * fingerprint-verified endpoint, sends `Auth { token: "PAIRING:..." }`,
 * then `PairingStart { device_name, platform, model }`, waits for
 * `PairingComplete { device_token, device_id }`, and stashes the
 * resulting `DeviceRecord` in secure-store before resolving.
 *
 * Returns the persisted DeviceRecord so the caller can immediately
 * transition to the auto-connect flow.
 */
export async function completePairing(
  qr: PairingQrPayload,
  onCode?: (code: string) => void,
): Promise<DeviceRecord> {
  // URL builder is a pure helper in pair.helpers so the branching is
  // testable without a WebSocket.
  const attempts = buildPairingAttemptUrls(qr)
  if (attempts.length === 0) {
    throw new Error('QR carried no addressable endpoint')
  }

  const meta = deviceMeta()
  const failures: string[] = []
  for (const url of attempts) {
    try {
      const token = await runPairingSocket(
        url,
        qr.pairing_token,
        qr.fingerprint,
        meta,
        onCode,
      )
      const record: DeviceRecord = {
        token: token.device_token,
        deviceId: token.device_id,
        ips: qr.ips,
        port: qr.port,
        fingerprint: qr.fingerprint,
        deviceHint: qr.device_hint,
        // Seed the reconnect cache with the endpoint that just worked,
        // not the first enumerated address, which this phone may not
        // be able to reach at all.
        lastIp: pairingUrlHost(url) ?? qr.ips[0] ?? null,
        lastPort: qr.port,
        ...(qr.host === undefined ? {} : { host: qr.host }),
        ...(qr.tailscale_host === undefined
          ? {}
          : { tailscaleHost: qr.tailscale_host }),
      }
      await saveDeviceToSecureStore(record)
      clearRevocation()
      console.log(`[pair] success via ${maskUrl(url)}`)
      return record
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      // The desktop answered no. Trying the next endpoint would only
      // prompt the user again for a request they already settled.
      if (pairingRefusal(msg)) throw e
      failures.push(`${maskUrl(url)}: ${msg}`)
      console.warn(`[pair] attempt failed at ${maskUrl(url)}: ${msg}`)
    }
  }
  // Include every attempted endpoint in the surfaced error so the UI
  // shows what actually went wrong per rung, not just the last one.
  throw new Error(
    failures.length > 0
      ? `pairing failed on every endpoint: ${failures.join('; ')}`
      : 'pairing failed on every endpoint',
  )
}

/**
 * Redact the host portion of a `wss://<host>:<port>/stream` URL for
 * user-facing error text: replaces IPv4 octets with `x` and keeps
 * `.local` names as-is (they are already human-readable and the QR
 * shared them anyway).
 */
function maskUrl(url: string): string {
  return url.replace(/\d+\.\d+\.\d+\.\d+/, (ip) =>
    ip
      .split('.')
      .map((_, i) => (i < 2 ? 'x' : _))
      .join('.'),
  )
}

function runPairingSocket(
  url: string,
  pairingToken: string,
  fingerprint: string,
  meta: DeviceMeta,
  onCode?: (code: string) => void,
): Promise<PairingReply> {
  let ws: PinnedWebSocket
  try {
    ws = new PinnedWebSocket(url, { fingerprint })
  } catch (e) {
    return Promise.reject(e instanceof Error ? e : new Error(String(e)))
  }
  return runPairingExchange(ws, { url, pairingToken, meta, onCode })
}

/**
 * Derive the metadata bundle the server persists at pairing time.
 * Values come from the OS via expo-constants; misses fall back to
 * generic strings so a device with an unusual `Constants` shape
 * still pairs.
 */
function deviceMeta(): DeviceMeta {
  const raw = Constants.deviceName ?? 'Mobile'
  const platform =
    Platform.OS === 'ios'
      ? 'ios'
      : Platform.OS === 'android'
        ? 'android'
        : Platform.OS
  return {
    device_name: raw,
    platform,
    model: null,
  }
}
