import {
  CanceledError,
  type PairingRefusal,
  type PairTry,
  pairingRefusal,
  parsePairingCodeFrame,
  parsePairingCompleteFrame,
} from './pair.helpers'

/**
 * The pairing handshake once a socket to the desktop is open, kept apart
 * from the native modules `pair.data` needs so it can be tested with a
 * fake socket.
 */

/** The part of a pinned socket the handshake uses. */
export interface PairingSocket {
  send(text: string): void
  close(): void
  onmessage: ((event: { data: string }) => void) | null
  onclose: ((event: { code: number; reason: string }) => void) | null
  onerror: ((event: { message: string }) => void) | null
}

/** How a pairing attempt ended without a paired device. */
export type PairFailure =
  /** The desktop answered no; final, whatever address answered. */
  | { kind: 'refused'; refusal: PairingRefusal; reason: string }
  /** No address in the QR answered within the cap. */
  | { kind: 'unreachable'; tries: PairTry[] }
  /** The connection dropped while the request was waiting for approval. */
  | { kind: 'interrupted' }

export class PairingFailed extends Error {
  constructor(readonly failure: PairFailure) {
    super(`pairing failed: ${failure.kind}`)
  }
}

export interface PairingReply {
  device_token: string
  device_id: string
}

/**
 * The desktop's own approval limit is 60 s from pairing_start; this only
 * catches a desktop that never answers at all, so it is the desktop that
 * decides when an unanswered request ends.
 */
const APPROVAL_TIMEOUT_MS = 75_000

/**
 * Run the pairing handshake on an open socket: auth with the pairing
 * token, then pairing_start, then wait for pairing_complete.
 */
export function runPairingExchange(
  ws: PairingSocket,
  pairingToken: string,
  meta: unknown,
  opts: {
    deadline: number
    signal: AbortSignal
    onAccepted: () => void
    onCode?: (code: string) => void
    unreachable: () => PairTry[]
  },
): Promise<PairingReply> {
  return new Promise<PairingReply>((resolve, reject) => {
    let settled = false
    let accepted = false
    const done = (fn: () => void) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      opts.signal.removeEventListener('abort', onAbort)
      fn()
      try {
        ws.close()
      } catch {
        /* already gone */
      }
    }
    const fail = (failure: PairFailure) =>
      done(() => reject(new PairingFailed(failure)))
    // Closing the socket is what withdraws the request on the desktop:
    // its prompt closes, and nothing is left there to approve.
    const onAbort = () => done(() => reject(new CanceledError()))
    let timer = setTimeout(
      () => fail({ kind: 'unreachable', tries: opts.unreachable() }),
      Math.max(0, opts.deadline - Date.now()),
    )
    if (opts.signal.aborted) {
      onAbort()
      return
    }
    opts.signal.addEventListener('abort', onAbort)

    ws.onmessage = (event) => {
      const complete = parsePairingCompleteFrame(event.data)
      if (complete) {
        done(() => resolve(complete))
        return
      }
      const code = parsePairingCodeFrame(event.data)
      if (code) {
        opts.onCode?.(code)
        return
      }
      let frame: { op?: string; body?: { reason?: string } }
      try {
        frame = JSON.parse(event.data)
      } catch {
        return
      }
      if (frame.op === 'auth_fail') {
        const reason = String(frame.body?.reason ?? 'auth_fail')
        console.log(`[pair] the desktop refused: ${reason}`)
        fail({ kind: 'refused', refusal: pairingRefusal(reason), reason })
        return
      }
      if (frame.op === 'auth_ok' && !accepted) {
        accepted = true
        clearTimeout(timer)
        timer = setTimeout(
          () =>
            fail({
              kind: 'refused',
              refusal: 'timed-out',
              reason: 'no answer from the desktop',
            }),
          APPROVAL_TIMEOUT_MS,
        )
        ws.send(
          JSON.stringify({
            op: 'pairing_start',
            body: { op_id: 1, body: meta },
          }),
        )
        opts.onAccepted()
      }
    }
    const lost = () =>
      accepted
        ? fail({ kind: 'interrupted' })
        : fail({ kind: 'unreachable', tries: opts.unreachable() })
    ws.onerror = lost
    ws.onclose = lost

    ws.send(
      JSON.stringify({
        op: 'auth',
        body: { token: `PAIRING:${pairingToken}` },
      }),
    )
  })
}
