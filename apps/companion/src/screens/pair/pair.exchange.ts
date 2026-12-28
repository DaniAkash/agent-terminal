import type { PinnedWebSocket } from '../../../modules/pinned-websocket'
import {
  parsePairingCodeFrame,
  parsePairingCompleteFrame,
} from './pair.helpers'

/** The part of a pinned socket the handshake uses. */
export type PairingSocket = Pick<
  PinnedWebSocket,
  'send' | 'close' | 'onopen' | 'onmessage' | 'onclose' | 'onerror'
>

export interface PairingReply {
  device_token: string
  device_id: string
}

export interface DeviceMeta {
  device_name: string
  platform: string
  model: string | null
}

/**
 * Two timeouts. Reaching the desktop is bounded to 15s so a wrong URL
 * fails fast enough that the next endpoint still has budget. Once the
 * desktop has accepted the pairing token it asks its user to approve,
 * which takes as long as a person takes: that wait runs up to the
 * desktop's own 60s limit plus a margin, so the desktop, not the phone,
 * decides when an unanswered request ends.
 */
const CONNECT_TIMEOUT_MS = 15_000
const APPROVAL_TIMEOUT_MS = 75_000

/**
 * The pairing handshake on a socket that is opening: auth with the
 * pairing token once it opens, `pairing_start` once the desktop accepts
 * the token, then wait for `pairing_complete`.
 *
 * Kept apart from `pair.data`, which needs native modules, so it can be
 * driven by a fake socket. Rejects with the desktop's `auth_fail` reason
 * verbatim, which is what `pairingRefusal` reads.
 */
export function runPairingExchange(
  ws: PairingSocket,
  opts: {
    url: string
    pairingToken: string
    meta: DeviceMeta
    onCode?: ((code: string) => void) | undefined
    connectTimeoutMs?: number
    approvalTimeoutMs?: number
  },
): Promise<PairingReply> {
  return new Promise<PairingReply>((resolve, reject) => {
    let settled = false
    const onTimeout = () => {
      if (settled) return
      settled = true
      ws.close()
      reject(new Error(`pairing timeout at ${opts.url}`))
    }
    let timer = setTimeout(
      onTimeout,
      opts.connectTimeoutMs ?? CONNECT_TIMEOUT_MS,
    )
    const done = (fn: () => void) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      fn()
      ws.close()
    }

    ws.onopen = () => {
      ws.send(
        JSON.stringify({
          op: 'auth',
          body: { token: `PAIRING:${opts.pairingToken}` },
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
        opts.onCode?.(code)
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
        timer = setTimeout(
          onTimeout,
          opts.approvalTimeoutMs ?? APPROVAL_TIMEOUT_MS,
        )
        ws.send(
          JSON.stringify({
            op: 'pairing_start',
            body: { op_id: 1, body: opts.meta },
          }),
        )
      }
    }
    ws.onerror = (event) => {
      done(() =>
        reject(new Error(event.message || `socket error at ${opts.url}`)),
      )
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
