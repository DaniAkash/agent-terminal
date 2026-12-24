import { describe, expect, mock, test } from 'bun:test'
import {
  PairingFailed,
  type PairingSocket,
  runPairingExchange,
} from './pair.exchange'
import { CanceledError, type PairTry } from './pair.helpers'

/** A socket the test drives by hand, recording what the phone sent. */
function fakeSocket() {
  const sent: { op: string; body: unknown }[] = []
  const socket: PairingSocket = {
    send: (text) => sent.push(JSON.parse(text)),
    close: mock(() => {}),
    onmessage: null,
    onclose: null,
    onerror: null,
  }
  const receive = (frame: unknown) =>
    socket.onmessage?.({ data: JSON.stringify(frame) })
  const drop = () => socket.onclose?.({ code: 1006, reason: 'gone' })
  return { socket, sent, receive, drop }
}

const TRIES: PairTry[] = [
  { host: '10.0.0.5', route: 'wifi', state: 'no-answer' },
]

function start(
  socket: PairingSocket,
  overrides: Partial<Parameters<typeof runPairingExchange>[3]> = {},
) {
  return runPairingExchange(
    socket,
    'pair-token',
    { device_name: 'Phone' },
    {
      deadline: Date.now() + 5_000,
      signal: new AbortController().signal,
      onAccepted: () => {},
      unreachable: () => TRIES,
      ...overrides,
    },
  )
}

async function failureOf(promise: Promise<unknown>) {
  try {
    await promise
  } catch (e) {
    if (e instanceof PairingFailed) return e.failure
    throw e
  }
  throw new Error('expected the exchange to fail')
}

const COMPLETE = {
  op: 'pairing_complete',
  body: { body: { device_token: 'dev-token', device_id: 'dev-1' } },
}

describe('runPairingExchange', () => {
  test('authenticates, asks to pair once accepted, and returns the token', async () => {
    const { socket, sent, receive } = fakeSocket()
    const onAccepted = mock(() => {})
    const reply = start(socket, { onAccepted })
    expect(sent.map((f) => f.op)).toEqual(['auth'])
    receive({ op: 'auth_ok', body: {} })
    expect(onAccepted).toHaveBeenCalledTimes(1)
    expect(sent.map((f) => f.op)).toEqual(['auth', 'pairing_start'])
    receive(COMPLETE)
    expect(await reply).toEqual({
      device_token: 'dev-token',
      device_id: 'dev-1',
    })
  })

  test('hands on the code the desktop shows beside its prompt', async () => {
    const { socket, receive } = fakeSocket()
    const onCode = mock((_code: string) => {})
    const reply = start(socket, { onCode })
    receive({ op: 'auth_ok', body: {} })
    receive({ op: 'pairing_code', body: { code: '482 913' } })
    expect(onCode).toHaveBeenCalledWith('482 913')
    receive(COMPLETE)
    await reply
  })

  test('a refusal from the desktop is final and says which one', async () => {
    const { socket, receive } = fakeSocket()
    const reply = start(socket)
    receive({ op: 'auth_ok', body: {} })
    receive({
      op: 'auth_fail',
      body: { reason: 'pairing_contested: another device used the same code' },
    })
    expect(await failureOf(reply)).toMatchObject({
      kind: 'refused',
      refusal: 'contested',
    })
  })

  test('a drop while the desktop is deciding is an interrupted request', async () => {
    const { socket, receive, drop } = fakeSocket()
    const reply = start(socket)
    receive({ op: 'auth_ok', body: {} })
    drop()
    expect(await failureOf(reply)).toEqual({ kind: 'interrupted' })
  })

  test('a drop before the desktop answers the token is unreachable', async () => {
    const { socket, drop } = fakeSocket()
    const reply = start(socket)
    drop()
    expect(await failureOf(reply)).toEqual({
      kind: 'unreachable',
      tries: TRIES,
    })
  })

  test('no answer by the deadline is unreachable', async () => {
    const { socket } = fakeSocket()
    const reply = start(socket, { deadline: Date.now() + 5 })
    expect(await failureOf(reply)).toEqual({
      kind: 'unreachable',
      tries: TRIES,
    })
    expect(socket.close).toHaveBeenCalled()
  })

  test('canceling on the phone withdraws the request', async () => {
    const { socket, receive } = fakeSocket()
    const controller = new AbortController()
    const reply = start(socket, { signal: controller.signal })
    receive({ op: 'auth_ok', body: {} })
    controller.abort()
    await expect(reply).rejects.toBeInstanceOf(CanceledError)
    expect(socket.close).toHaveBeenCalled()
  })
})
