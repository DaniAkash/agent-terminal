import { describe, expect, mock, test } from 'bun:test'
import { type PairingSocket, runPairingExchange } from './pair.exchange'
import { type PairingRefusal, pairingRefusal } from './pair.helpers'

/** A socket the test drives by hand, recording what the phone sent. */
function fakeSocket() {
  const sent: { op: string; body: unknown }[] = []
  const socket: PairingSocket = {
    send: (text) => sent.push(JSON.parse(text)),
    close: mock(() => {}),
    onopen: null,
    onmessage: null,
    onclose: null,
    onerror: null,
  }
  const open = () => socket.onopen?.()
  const receive = (frame: unknown) =>
    socket.onmessage?.({ data: JSON.stringify(frame) })
  const drop = () => socket.onclose?.({ code: 1006, reason: 'gone' })
  return { socket, sent, open, receive, drop }
}

const URL = 'wss://10.0.0.5:47823/stream'
const META = { device_name: 'Phone', platform: 'ios', model: null }

function start(
  socket: PairingSocket,
  overrides: Partial<Parameters<typeof runPairingExchange>[1]> = {},
) {
  return runPairingExchange(socket, {
    url: URL,
    pairingToken: 'pair-token',
    meta: META,
    connectTimeoutMs: 5_000,
    approvalTimeoutMs: 5_000,
    ...overrides,
  })
}

async function errorOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise
  } catch (e) {
    return e instanceof Error ? e.message : String(e)
  }
  throw new Error('expected the exchange to fail')
}

/** Every code the desktop prefixes a refusal with, approval and contest alike. */
const REFUSALS: [string, PairingRefusal][] = [
  ['pairing_declined: the request was declined', 'declined'],
  ['pairing_timeout: not approved in time', 'timeout'],
  ['pairing_canceled: the window closed', 'canceled'],
  [
    'pairing_contested: another device used the same pairing code, so neither was paired',
    'contested',
  ],
]

const COMPLETE = {
  op: 'pairing_complete',
  body: { body: { device_token: 'dev-token', device_id: 'dev-1' } },
}

describe('runPairingExchange', () => {
  test('auths on open, asks to pair once accepted, and returns the token', async () => {
    const { socket, sent, open, receive } = fakeSocket()
    const reply = start(socket)
    expect(sent).toEqual([])
    open()
    expect(sent).toEqual([
      { op: 'auth', body: { token: 'PAIRING:pair-token' } },
    ])
    receive({ op: 'auth_ok', body: { device_name: 'Desk' } })
    expect(sent[1]).toEqual({
      op: 'pairing_start',
      body: { op_id: 1, body: META },
    })
    receive(COMPLETE)
    expect(await reply).toEqual({
      device_token: 'dev-token',
      device_id: 'dev-1',
    })
    expect(socket.close).toHaveBeenCalled()
  })

  test('hands on the code the desktop shows beside its approval prompt', async () => {
    const { socket, open, receive } = fakeSocket()
    const onCode = mock((_code: string) => {})
    const reply = start(socket, { onCode })
    open()
    receive({ op: 'auth_ok', body: {} })
    receive({ op: 'pairing_code', body: { code: '482 913' } })
    expect(onCode).toHaveBeenCalledWith('482 913')
    receive(COMPLETE)
    await reply
  })

  test.each(REFUSALS)(
    'a refusal (%s) rejects with the reason pairingRefusal reads',
    async (reason, refusal) => {
      const { socket, open, receive } = fakeSocket()
      const reply = start(socket)
      open()
      receive({ op: 'auth_ok', body: {} })
      receive({ op: 'auth_fail', body: { reason } })
      const message = await errorOf(reply)
      expect(message).toBe(reason)
      expect(pairingRefusal(message)).toBe(refusal)
      expect(socket.close).toHaveBeenCalled()
    },
  )

  test('a pairing token the desktop no longer knows is not a refusal', async () => {
    const { socket, open, receive } = fakeSocket()
    const reply = start(socket)
    open()
    receive({ op: 'auth_fail', body: { reason: 'bad token' } })
    expect(pairingRefusal(await errorOf(reply))).toBeNull()
  })

  test('a drop while the desktop is deciding is interrupted, and worth the next address', async () => {
    const { socket, open, receive, drop } = fakeSocket()
    const reply = start(socket)
    open()
    receive({ op: 'auth_ok', body: {} })
    drop()
    const message = await errorOf(reply)
    expect(message).toBe('socket closed before pairing_complete: 1006')
    expect(pairingRefusal(message)).toBeNull()
  })

  test('a socket error rejects with what the socket said', async () => {
    const { socket } = fakeSocket()
    const reply = start(socket)
    socket.onerror?.({ message: 'TLS fingerprint mismatch' })
    expect(await errorOf(reply)).toBe('TLS fingerprint mismatch')
  })

  test('no answer to the token by the connect deadline times out', async () => {
    const { socket, open } = fakeSocket()
    const reply = start(socket, { connectTimeoutMs: 5 })
    open()
    expect(await errorOf(reply)).toBe(`pairing timeout at ${URL}`)
    expect(socket.close).toHaveBeenCalled()
  })

  test('once accepted, the wait runs to the approval deadline instead', async () => {
    const { socket, open, receive } = fakeSocket()
    const reply = start(socket, {
      connectTimeoutMs: 5,
      approvalTimeoutMs: 40,
    })
    open()
    receive({ op: 'auth_ok', body: {} })
    await new Promise((r) => setTimeout(r, 15))
    receive(COMPLETE)
    expect((await reply).device_id).toBe('dev-1')
  })

  test('no decision by the approval deadline times out', async () => {
    const { socket, open, receive } = fakeSocket()
    const reply = start(socket, { approvalTimeoutMs: 5 })
    open()
    receive({ op: 'auth_ok', body: {} })
    expect(await errorOf(reply)).toBe(`pairing timeout at ${URL}`)
  })
})
