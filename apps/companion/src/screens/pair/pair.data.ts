import Constants from 'expo-constants'
import { Platform } from 'react-native'
import type { DeviceRecord } from '@/modules/stores/$devices'
import { saveDeviceToSecureStore } from '@/modules/stores/$devices'
import { clearRevocation } from '@/modules/stores/$revocation'
import { PinnedWebSocket } from '../../../modules/pinned-websocket'
import {
  buildPairingAttemptUrls,
  pairingRefusal,
  pairingUrlHost,
  parsePairingCodeFrame,
  parsePairingCompleteFrame,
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

interface PairingReply {
  device_token: string
  device_id: string
}

interface DeviceMeta {
  device_name: string
  platform: string
  model: string | null
}

/**
 * Open a WSS socket, send the auth + pairing frames, and resolve
 * with the minted device token.
 *
 * Two timeouts. Reaching the desktop is bounded to 15s so a wrong URL
 * fails fast enough that the next endpoint still has budget. Once the
 * desktop has accepted the pairing token it asks its user to approve,
 * which takes as long as a person takes: that wait runs up to the
 * desktop's own 60s limit plus a margin, so the desktop, not the phone,
 * decides when an unanswered request ends.
 */
const CONNECT_TIMEOUT_MS = 15_000
const APPROVAL_TIMEOUT_MS = 75_000

function runPairingSocket(
  url: string,
  pairingToken: string,
  fingerprint: string,
  meta: DeviceMeta,
  onCode?: (code: string) => void,
): Promise<PairingReply> {
  return new Promise<PairingReply>((resolve, reject) => {
    let settled = false
    let ws: PinnedWebSocket
    try {
      ws = new PinnedWebSocket(url, { fingerprint })
    } catch (e) {
      reject(e instanceof Error ? e : new Error(String(e)))
      return
    }
    const onTimeout = () => {
      if (settled) return
      settled = true
      ws.close()
      reject(new Error(`pairing timeout at ${url}`))
    }
    let timer = setTimeout(onTimeout, CONNECT_TIMEOUT_MS)
    const done = (fn: () => void) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      fn()
      ws.close()
    }

    ws.onopen = () => {
      // Auth with the PAIRING: prefix. Server dispatches into its
      // pairing_flow sub-task on receipt.
      ws.send(
        JSON.stringify({
          op: 'auth',
          body: { token: `PAIRING:${pairingToken}` },
        }),
      )
    }
    ws.onmessage = (event) => {
      const raw = event.data
      const complete = parsePairingCompleteFrame(raw)
      if (complete) {
        done(() => resolve(complete))
        return
      }
      const code = parsePairingCodeFrame(raw)
      if (code) {
        onCode?.(code)
        return
      }
      let frame: { op?: string; body?: { reason?: string } }
      try {
        frame = JSON.parse(raw)
      } catch (e) {
        done(() => reject(e instanceof Error ? e : new Error(String(e))))
        return
      }
      if (frame.op === 'auth_fail') {
        done(() => reject(new Error(String(frame.body?.reason ?? 'auth_fail'))))
        return
      }
      if (frame.op === 'auth_ok') {
        clearTimeout(timer)
        timer = setTimeout(onTimeout, APPROVAL_TIMEOUT_MS)
        // Send our metadata so the server can mint the token.
        ws.send(
          JSON.stringify({
            op: 'pairing_start',
            body: {
              op_id: 1,
              body: {
                device_name: meta.device_name,
                platform: meta.platform,
                model: meta.model,
              },
            },
          }),
        )
      }
    }
    ws.onerror = (event) => {
      done(() => reject(new Error(event.message || `socket error at ${url}`)))
    }
    ws.onclose = (event) => {
      if (settled) return
      done(() =>
        reject(
          new Error(`socket closed before pairing_complete: ${event.code}`),
        ),
      )
    }
  })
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
