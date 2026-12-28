import {
  clearDesktopPushStatus,
  noteDesktopPushStatus,
} from '@/modules/push/$push'
import { $activeDevice, applyDesktopRoutes } from '@/modules/stores/$devices'
import type { DeviceRecord } from '@/modules/stores/$devices.types'
import { $session, resetSession } from '@/modules/stores/$session'
import { clearTabStates, noteTabState } from '@/modules/stores/$tabState'
import type {
  BumpRecencyBody,
  ClientFrame,
  CreateProjectBody,
  CreateTabBody,
  RegisterPushBody,
  RemoveProjectBody,
  RemoveTabBody,
  RenameProjectBody,
  RenameTabBody,
  ReorderTabsBody,
  ServerFrame,
  TabStateSummary,
} from '@/modules/wss/protocol.gen'
import { PinnedWebSocket } from '../../../modules/pinned-websocket'
import {
  computeBackoffDelay,
  ladderPassResult,
  lanProbeDelay,
  SAME_URL_RETRIES_BEFORE_LADDER,
  shouldProbeForLan,
  shouldStopRetrying,
  shouldWalkLadder,
  stoppedMessage,
} from './client.helpers'
import { currentNetwork } from './net-context'
import {
  drainWrites,
  enqueueWrite,
  type QueuedWrite,
  tallyByTab,
} from './outbox.helpers'
import {
  kindsFor,
  localCandidates,
  routeCandidates,
  routeKind,
} from './route-policy.helpers'

export type TabHandlers = {
  onSnapshot: (payload: string, seq: number) => void
  onBytes: (b64: string, seq: number) => void
  onResized?: (cols: number, rows: number) => void
  onTabState?: (state: TabStateSummary) => void
}

/**
 * Whether attaching should also restate this phone's viewport. A
 * handshake replay keeps whatever the desktop decided, because it also
 * fires for a socket that dropped while the app was backgrounded.
 */
type ViewportReclaim = 'reclaim' | 'keep'

type TabSubscription = TabHandlers & {
  scrollback: number
  lastSeq: number | null
}

const subscriptions = new Map<string, TabSubscription>()

type ConnectionState = {
  socket: PinnedWebSocket | null
  socketGeneration: number
  url: string | null
  token: string | null
  reconnectAttempts: number
  reconnectTimer: ReturnType<typeof setTimeout> | null
  heartbeatTimer: ReturnType<typeof setInterval> | null
  pongDeadline: number | null
  /**
   * Wall-clock ms of the last inbound frame of any kind. Feeds the
   * watchdog (receive-side liveness) and probeConnection (foreground
   * probe waits for lastFrameAt to bump past a captured baseline).
   */
  lastFrameAt: number | null
  intentionallyDisconnected: boolean
  probing: boolean
  ladderInFlight: boolean
  /** Ladder passes that failed in a row since the last connection or reset. */
  failedPasses: number
  /** True once retrying stopped because no route answered. */
  stopped: boolean
  /** True while switching to a better route, so the UI stays "connected". */
  migrating: boolean
  /** Timer for the next LAN probe while connected over Tailscale. */
  upgradeTimer: ReturnType<typeof setTimeout> | null
  lanProbes: number
}

const state: ConnectionState = {
  socket: null,
  socketGeneration: 0,
  url: null,
  token: null,
  reconnectAttempts: 0,
  reconnectTimer: null,
  heartbeatTimer: null,
  pongDeadline: null,
  lastFrameAt: null,
  intentionallyDisconnected: false,
  probing: false,
  ladderInFlight: false,
  failedPasses: 0,
  stopped: false,
  migrating: false,
  upgradeTimer: null,
  lanProbes: 0,
}

const HEARTBEAT_INTERVAL_MS = 15_000
const PONG_TIMEOUT_MS = 30_000
// Watchdog: force-close if no inbound frame in this window. Sized just
// above heartbeat's worst-case round-trip (15 s ping cadence + 30 s
// pong window) so a normal missed pong doesn't trip it, but a truly
// silent socket doesn't linger past ~45 s.
const FRAME_STALE_MS = 45_000
// probeConnection budget: on foreground / network transition we send
// a ping and wait for ANY inbound frame this long before declaring the
// socket dead.
const PROBE_TIMEOUT_MS = 3_000
const PROBE_POLL_MS = 100

function connect(url: string, token: string): void {
  // Every connection is TLS-pinned end-to-end. The PinnedWebSocket
  // constructor rejects non-wss:// URLs synchronously so a stale ws://
  // URL from a legacy paired record fails loudly at construction rather
  // than silently downgrading the transport.
  console.log('[wss.client] connect()', {
    url,
    tokenLen: token.length,
  })
  clearTimers()
  dropSocket()
  state.url = url
  state.token = token
  state.intentionallyDisconnected = false
  state.stopped = false
  state.reconnectAttempts = 0
  openSocket()
}

/**
 * Let go of the current socket without treating it as a failure: no
 * reconnect, no status change. The generation bump makes any late callback
 * from it a no-op.
 */
function dropSocket(): void {
  if (!state.socket) return
  state.socketGeneration += 1
  try {
    state.socket.close()
  } catch {
    /* best-effort; a dead socket may throw */
  }
  state.socket = null
}

/**
 * Walk the routes this network can use for a paired desktop, in the order
 * the route policy gives (LAN first on Wi-Fi, Tailscale only on cellular),
 * probing each with a bounded 2s TLS-pinned open. The first that answers is
 * handed to `connect()`.
 *
 * A pass where nothing answers counts towards the give-up window: after
 * `FAILED_PASSES_BEFORE_STOP` passes, or at once when there is no route to
 * try, the client stops with a message instead of retrying forever, and
 * resumes on the next network change, foreground or Retry. Otherwise the
 * next pass is scheduled with backoff.
 *
 * Only one pass runs at a time; a call while one is running returns false
 * without counting.
 */
async function autoConnect(device: DeviceRecord): Promise<boolean> {
  if (state.ladderInFlight) return false
  state.ladderInFlight = true
  try {
    const network = currentNetwork().kind
    const candidates = routeCandidates(device, network)
    // A count, the network kind and the desktop hint, never the URLs: LAN
    // addresses and names are private topology that ends up in bug reports.
    console.log('[wss.client] autoConnect ladder', {
      rungs: candidates.length,
      network,
      hint: device.deviceHint,
    })
    let abortedByIntent = false
    for (let i = 0; i < candidates.length; i++) {
      const candidate = candidates[i]
      if (candidate === undefined) continue
      if (state.intentionallyDisconnected) {
        abortedByIntent = true
        break
      }
      const reachable = await probeSocket(candidate, 2000)
      // A Disconnect that landed while this probe was out must win: connect()
      // would clear the intent and open a socket behind the person's back.
      if (state.intentionallyDisconnected) {
        abortedByIntent = true
        break
      }
      if (reachable) {
        console.log('[wss.client] autoConnect rung hit', {
          rung: i + 1,
          route: routeKind(candidate, device),
        })
        connect(candidate, device.token)
        return true
      }
    }
    if (ladderPassResult(false, abortedByIntent) === 'aborted') return false
    state.failedPasses += 1
    console.warn('[wss.client] autoConnect: all rungs failed', {
      failedPasses: state.failedPasses,
    })
    $session.setKey('status', 'unreachable')
    if (shouldStopRetrying(state.failedPasses, candidates.length)) {
      stopRetrying(network === 'none')
      return false
    }
    $session.setKey(
      'lastError',
      `Can't find desktop on this network (${device.deviceHint})`,
    )
    if (!state.intentionallyDisconnected) {
      state.reconnectAttempts = Math.max(
        state.reconnectAttempts,
        SAME_URL_RETRIES_BEFORE_LADDER,
      )
      scheduleReconnect()
    }
    return false
  } finally {
    state.ladderInFlight = false
  }
}

/**
 * Stop retrying: no route answered for the whole window, or there is no
 * route to try. The screen says why and offers Retry; a network change or
 * foreground starts again on its own.
 */
function stopRetrying(offline: boolean): void {
  console.warn('[wss.client] stopped retrying', { offline })
  state.stopped = true
  clearTimers()
  $session.set({
    ...$session.get(),
    status: 'unreachable',
    stopped: true,
    lastError: stoppedMessage(offline),
  })
}

/**
 * Start connecting again with a fresh give-up window. Used by the network
 * and foreground listeners and by Retry.
 */
export function reconnectFresh(device: DeviceRecord): Promise<boolean> {
  // The ladder can take seconds before a socket opens and says so itself.
  if ($session.get().status === 'user_disconnected') {
    $session.setKey('status', 'connecting')
  }
  state.intentionallyDisconnected = false
  state.stopped = false
  state.failedPasses = 0
  state.reconnectAttempts = 0
  if ($session.get().stopped) $session.setKey('stopped', false)
  return autoConnect(device)
}

/**
 * Re-choose the route after the network moved while connected.
 *
 * Probes, in policy order, every route better than the current one for the
 * new network; the first that answers gets the connection (see
 * `switchRoute`). When none does, a current route this network can still
 * use is kept; one it cannot (a LAN address after leaving Wi-Fi) is closed
 * so the reconnect path takes over with the new order.
 */
export async function migrateRoute(device: DeviceRecord): Promise<void> {
  if (state.migrating || state.ladderInFlight) return
  state.lanProbes = 0
  if ($session.get().status !== 'connected' || state.url === null) {
    await reconnectFresh(device)
    return
  }
  const network = currentNetwork().kind
  const candidates = routeCandidates(device, network)
  const currentIdx = candidates.indexOf(state.url)
  const better =
    currentIdx === -1 ? candidates : candidates.slice(0, currentIdx)
  for (const url of better) {
    if ($session.get().status !== 'connected') return
    if (await probeSocket(url, 2000)) {
      switchRoute(url, device)
      return
    }
  }
  if (currentIdx === -1) {
    forceCloseAndReconnect('network changed')
    return
  }
  scheduleLanProbe(true)
}

/**
 * Move the live connection onto `url`, which has just answered a probe.
 *
 * The old socket is dropped and the new one opened under the migrating
 * flag, so the status stays `connected` and the UI does not flash a
 * reconnect. Every terminal keeps its stream cursor, and the auth handshake
 * replays them as resumes, so the sessions continue from where they were.
 * The gap is one TLS handshake plus auth. Holding two authenticated
 * sockets at once would need a second copy of the outbox, cursors and
 * heartbeat; probing first gives the same guarantee of never leaving a
 * working route for a dead one.
 */
function switchRoute(url: string, device: DeviceRecord): void {
  // The probe that found this route may have finished after a Disconnect.
  if (state.intentionallyDisconnected) return
  console.log('[wss.client] switching route', {
    from: state.url ? routeKind(state.url, device) : null,
    to: routeKind(url, device),
  })
  state.migrating = true
  clearTimers()
  dropSocket()
  rejectAllPending(new Error('connection moved to a better route'))
  state.url = url
  state.reconnectAttempts = 0
  openSocket()
}

/**
 * While connected over Tailscale on a network that may have a local path,
 * keep looking for the LAN and move to it when it answers: coming home
 * should not leave the phone on the slower route.
 */
function scheduleLanProbe(reset: boolean): void {
  if (state.upgradeTimer) clearTimeout(state.upgradeTimer)
  state.upgradeTimer = null
  if (reset) state.lanProbes = 0
  const device = $activeDevice.get().record
  if (!device || state.url === null) return
  const network = currentNetwork().kind
  const locals = localCandidates(device, network)
  if (
    !shouldProbeForLan(routeKind(state.url, device), network, locals.length)
  ) {
    return
  }
  const delay = lanProbeDelay(state.lanProbes)
  state.lanProbes += 1
  state.upgradeTimer = setTimeout(() => {
    state.upgradeTimer = null
    void probeForLan()
  }, delay)
}

async function probeForLan(): Promise<void> {
  const device = $activeDevice.get().record
  if (!device || state.migrating || $session.get().status !== 'connected') {
    return
  }
  for (const url of localCandidates(device, currentNetwork().kind)) {
    if ($session.get().status !== 'connected') return
    if (await probeSocket(url, 2000)) {
      switchRoute(url, device)
      return
    }
  }
  scheduleLanProbe(false)
}

function probeSocket(url: string, timeoutMs: number): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    let done = false
    const finish = (ok: boolean) => {
      if (done) return
      done = true
      resolve(ok)
    }
    const fingerprint = $activeDevice.get().record?.fingerprint
    if (!fingerprint) {
      finish(false)
      return
    }
    let ws: PinnedWebSocket
    try {
      ws = new PinnedWebSocket(url, { fingerprint })
    } catch {
      finish(false)
      return
    }
    const timer = setTimeout(() => {
      try {
        ws.close()
      } catch {
        /* ignore */
      }
      finish(false)
    }, timeoutMs)
    ws.onopen = () => {
      clearTimeout(timer)
      try {
        ws.close()
      } catch {
        /* ignore */
      }
      finish(true)
    }
    ws.onerror = () => {
      clearTimeout(timer)
      finish(false)
    }
    ws.onclose = () => {
      clearTimeout(timer)
      finish(false)
    }
  })
}

export function disconnect(): void {
  state.intentionallyDisconnected = true
  clearTimers()
  state.socket?.close()
  state.socket = null
  // The map mirrors what is mounted on screen, not what this socket was
  // carrying: clearing it here left a mounted terminal with nothing for
  // the next connection to replay, because its subscribe effect is keyed
  // on the session it shows and never re-runs. The cursors go, so the
  // next desktop answers with a fresh snapshot rather than resuming from
  // a sequence number that was another connection's.
  forgetStreamCursors()
  clearTabStates()
  // Queued keystrokes belong to the connection being torn down. Carrying
  // them into whatever is connected next is exactly what flushOutbox
  // refuses to do, so they go with it.
  outbox = []
  resetSession()
  // Push capability is a property of the connection, not of the app
  // run. See clearDesktopPushStatus.
  clearDesktopPushStatus()
}

/**
 * The person tapped Disconnect: tear down, and stay down until they tap
 * Reconnect or pair again. The lifecycle listeners skip this status, so
 * neither a foreground nor a network change brings the socket back.
 */
export function disconnectByUser(): void {
  disconnect()
  $session.setKey('status', 'user_disconnected')
}

/**
 * Keep every registration but forget where its stream had got to.
 *
 * Unmounting is what removes a registration; a dead socket must not,
 * or the screen still showing a session has no way to ask for it again.
 */
function forgetStreamCursors(): void {
  for (const sub of subscriptions.values()) sub.lastSeq = null
}

/**
 * Whether a frame other than `auth` may go out right now.
 *
 * An open socket is not an authenticated one. The desktop closes any
 * connection whose first frame is not `Auth` (wss_server, connection_task),
 * so anything that overtakes the handshake does not merely fail: it kills
 * the connection it was sent on.
 */
function canSend(): boolean {
  return (
    state.socket?.readyState === PinnedWebSocket.OPEN &&
    $session.get().status === 'connected'
  )
}

export function subscribeToTab(
  tabId: string,
  scrollback: number,
  handlers: TabHandlers,
): void {
  const prior = subscriptions.get(tabId)
  const sub: TabSubscription = {
    ...handlers,
    scrollback,
    lastSeq: prior?.lastSeq ?? null,
  }
  subscriptions.set(tabId, sub)
  if ($session.get().status === 'connected') {
    sendSubscribeOrResume(tabId, sub)
  }
}

export function unsubscribeFromTab(tabId: string): void {
  const had = subscriptions.delete(tabId)
  declaredViewports.delete(tabId)
  if (!had) return
  if ($session.get().status === 'connected') {
    send({ op: 'unsubscribe', body: { tab_id: tabId } })
  }
}

/**
 * Detach every open session from the desktop without forgetting it.
 *
 * The desktop hands the terminal width to whichever surface declared
 * last and never takes it away on its own, so a phone that walks off
 * with the grid has to give it back explicitly. Detaching is how: the
 * desktop renegotiates down to the clients that are left, which while
 * the app is backgrounded means itself.
 *
 * Registrations and stream cursors stay, so coming back is a resume that
 * replays the bytes missed rather than a fresh snapshot.
 */
export function releaseTabSubscriptions(): void {
  for (const tabId of subscriptions.keys()) {
    send({ op: 'unsubscribe', body: { tab_id: tabId } })
  }
}

/**
 * Re-attach every open session, claiming the width back for the phone.
 *
 * Only for a socket that survived: a reconnect replays its subscriptions
 * as part of the handshake, and asking twice buys a second snapshot and
 * nothing else.
 */
export function reclaimTabSubscriptions(): void {
  for (const [tabId, sub] of subscriptions) {
    sendSubscribeOrResume(tabId, sub)
  }
}

/**
 * Keystrokes typed while the socket is down are held rather than dropped on
 * the floor, which is what `send` did silently. They are replayed on
 * reconnect only into the session they were typed into; see `flushOutbox`.
 */
let outbox: QueuedWrite[] = []

export function writeToTab(tabId: string, data: string): void {
  if (!canSend()) {
    outbox = enqueueWrite(outbox, { tabId, data })
    return
  }
  send({ op: 'write', body: { tab_id: tabId, data } })
}

/**
 * What the last reconnect actually replayed, per session.
 *
 * Read after the fact rather than before: `flushOutbox` runs inside
 * auth_ok and empties the queue, so by the time anything renders the
 * reconnect there is nothing left to count.
 */
let flushed = new Map<string, number>()

/** How many keystrokes the last reconnect replayed into a session. */
export function flushedWritesFor(tabId: string): number {
  return flushed.get(tabId) ?? 0
}

/**
 * Replay what was typed offline, into the same sessions it was typed into.
 *
 * Anything whose session is no longer subscribed is discarded rather than
 * sent somewhere else. A queued `rm` landing in a different shell than the
 * one the user was looking at is the failure this guards against, and
 * dropping keystrokes is the safe side of that trade.
 */
function flushOutbox(): void {
  const { flush, dropped } = drainWrites(outbox, (tabId) =>
    subscriptions.has(tabId),
  )
  outbox = []
  // Recomputed on every reconnect, including an empty one, so a later
  // outage with nothing typed cannot report the previous one's count.
  flushed = tallyByTab(flush)
  if (dropped.length > 0) {
    console.log('[wss.client] dropped queued writes', { count: dropped.length })
  }
  for (const write of flush) {
    send({ op: 'write', body: { tab_id: write.tabId, data: write.data } })
  }
}

/**
 * The grid each registered session last measured here.
 *
 * Kept because a declaration is a claim on the terminal width, and a
 * claim has to be repeatable: re-attaching or coming back into view has
 * to restate the grid without waiting for the WebView to happen to
 * resize again.
 */
const declaredViewports = new Map<string, { cols: number; rows: number }>()

export function resizeTab(tabId: string, cols: number, rows: number): void {
  declaredViewports.set(tabId, { cols, rows })
  send({ op: 'resize', body: { tab_id: tabId, cols, rows } })
}

/**
 * Re-declare the grid this session already measured.
 *
 * Silent until something has been measured, which is every first attach:
 * the WebView's own first resize is the declaration then.
 */
export function reclaimViewport(tabId: string): void {
  const declared = declaredViewports.get(tabId)
  if (!declared) return
  send({
    op: 'resize',
    body: { tab_id: tabId, cols: declared.cols, rows: declared.rows },
  })
}

// -------- Phase B: mobile CRUD senders --------
//
// Every sender returns Promise<void>. The server signals success with
// an `op_ok` frame (React reports it via IPC after applying the
// mutation) and failure with `op_error`. Both frames carry the op_id
// so this client can route them back to the right pending promise.
// Callers `await` and `.catch(...)` as with any async call.
//
// op_id is a monotonic per-process counter. Overflow after 2^53 is
// theoretical for a single mobile session; skip the wrap logic.

let nextOpId = 1

interface PendingOp {
  resolve: () => void
  reject: (err: Error) => void
  timer: ReturnType<typeof setTimeout>
}

const pendingOps = new Map<number, PendingOp>()

const OP_TIMEOUT_MS = 10_000

/**
 * Reject every in-flight CRUD op with `err`. Called on any hard close
 * so callers don't sit spinning for the 10-second op timeout when the
 * socket is already gone.
 */
function rejectAllPending(err: Error): void {
  for (const [, pending] of pendingOps) {
    clearTimeout(pending.timer)
    pending.reject(err)
  }
  pendingOps.clear()
}

// Shared pending-op plumbing: register the op_id in the pending map,
// arm the timeout, then send the fully-typed frame. Every caller passes
// a `ClientFrame` built from the generated union — no casts, no escape
// hatches. TypeScript enforces the exact wire shape at each sender's
// construction site; a drifted field is a compile error, not a runtime
// server-close-and-reconnect loop.
function sendPending(opId: number, frame: ClientFrame): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    // Fast-fail while there is no authenticated connection. `send(frame)`
    // silently no-ops then, which without this check would leave the
    // pending entry armed and the caller waiting the full 10 s timeout for
    // a misleading "timed out" error when the actual state is "not
    // connected".
    if (!canSend()) {
      reject(new Error(`${frame.op} failed: not connected`))
      return
    }
    const timer = setTimeout(() => {
      if (pendingOps.has(opId)) {
        pendingOps.delete(opId)
        reject(new Error(`${frame.op} timed out after ${OP_TIMEOUT_MS} ms`))
      }
    }, OP_TIMEOUT_MS)
    pendingOps.set(opId, { resolve, reject, timer })
    send(frame)
  })
}

export function sendCreateProject(body: CreateProjectBody): Promise<void> {
  const op_id = nextOpId++
  const frame: ClientFrame = { op: 'create_project', body: { op_id, body } }
  return sendPending(op_id, frame)
}

export function sendCreateTab(body: CreateTabBody): Promise<void> {
  const op_id = nextOpId++
  const frame: ClientFrame = { op: 'create_tab', body: { op_id, body } }
  return sendPending(op_id, frame)
}

export function sendRenameProject(body: RenameProjectBody): Promise<void> {
  const op_id = nextOpId++
  const frame: ClientFrame = { op: 'rename_project', body: { op_id, body } }
  return sendPending(op_id, frame)
}

export function sendRenameTab(body: RenameTabBody): Promise<void> {
  const op_id = nextOpId++
  const frame: ClientFrame = { op: 'rename_tab', body: { op_id, body } }
  return sendPending(op_id, frame)
}

export function sendRemoveProject(body: RemoveProjectBody): Promise<void> {
  const op_id = nextOpId++
  const frame: ClientFrame = { op: 'remove_project', body: { op_id, body } }
  return sendPending(op_id, frame)
}

export function sendRemoveTab(body: RemoveTabBody): Promise<void> {
  const op_id = nextOpId++
  const frame: ClientFrame = { op: 'remove_tab', body: { op_id, body } }
  return sendPending(op_id, frame)
}

export function sendBumpRecency(body: BumpRecencyBody): Promise<void> {
  const op_id = nextOpId++
  const frame: ClientFrame = { op: 'bump_recency', body: { op_id, body } }
  return sendPending(op_id, frame)
}

export function sendReorderTabs(body: ReorderTabsBody): Promise<void> {
  const op_id = nextOpId++
  const frame: ClientFrame = { op: 'reorder_tabs', body: { op_id, body } }
  return sendPending(op_id, frame)
}

/**
 * Register this device's push token and preferences.
 *
 * Do not call this directly: go through `syncRegistration`, which gates
 * on the desktop having advertised push support. A desktop older than
 * this feature cannot deserialise the frame and closes the whole
 * session on it, so an ungated send disconnects the terminal stream
 * rather than merely failing.
 */
export function sendRegisterPush(body: RegisterPushBody): Promise<void> {
  const op_id = nextOpId++
  const frame: ClientFrame = { op: 'register_push', body: { op_id, body } }
  return sendPending(op_id, frame)
}

export function sendUnregisterPush(): Promise<void> {
  const op_id = nextOpId++
  const frame: ClientFrame = { op: 'unregister_push', body: { op_id } }
  return sendPending(op_id, frame)
}

function sendSubscribeOrResume(
  tabId: string,
  sub: TabSubscription,
  reclaim: ViewportReclaim = 'reclaim',
): void {
  if (sub.lastSeq !== null) {
    console.log('[wss.client] resume', { tabId, lastSeq: sub.lastSeq })
    send({
      op: 'resume',
      body: {
        tab_id: tabId,
        scrollback: sub.scrollback,
        last_seq: sub.lastSeq,
      },
    })
  } else {
    console.log('[wss.client] subscribe', { tabId })
    send({
      op: 'subscribe',
      body: { tab_id: tabId, scrollback: sub.scrollback },
    })
  }
  // Attaching makes a new subscriber on the desktop, which knows nothing
  // about the grid this phone is painting into and will size the session
  // for whoever claimed the width last. Restating it here is what keeps a
  // reconnect from coming back at the desktop's column count.
  //
  // A handshake replay is the exception: it also runs for a socket that
  // dropped while the app sat in the background, and taking the width
  // there would undo the release that backgrounding just performed, for
  // a screen nobody is looking at.
  if (reclaim === 'reclaim') reclaimViewport(tabId)
}

function send(frame: ClientFrame): void {
  if (state.socket?.readyState !== PinnedWebSocket.OPEN) return
  if (frame.op !== 'auth' && !canSend()) return
  state.socket.send(JSON.stringify(frame))
}

function openSocket(): void {
  if (!state.url || !state.token) {
    console.warn('[wss.client] openSocket skipped, missing url or token')
    return
  }
  if (!state.migrating) $session.setKey('status', 'connecting')
  // Nothing has been advertised on the socket about to open, and the
  // desktop answering it may not be the one that answered the last.
  clearDesktopPushStatus()
  console.log('[wss.client] opening WebSocket to', state.url)
  const ws = tryConstructSocket(state.url)
  if (!ws) return
  state.socketGeneration += 1
  const generation = state.socketGeneration
  state.socket = ws
  // Fresh socket, no history. Watchdog needs a baseline so it doesn't
  // fire on the first tick before any frame has arrived.
  state.lastFrameAt = Date.now()
  ws.onopen = () => {
    if (!isCurrentGeneration(generation)) return
    handleOpen()
  }
  ws.onmessage = (event) => {
    if (!isCurrentGeneration(generation)) return
    handleFrame(event.data)
  }
  ws.onclose = (event) => {
    if (!isCurrentGeneration(generation)) return
    forceCloseAndReconnect(event.reason || `socket closed (${event.code})`)
  }
  ws.onerror = (event) => {
    if (!isCurrentGeneration(generation)) return
    // Route through forceCloseAndReconnect so a zombie socket that
    // fires onerror without a matching onclose still tears down.
    // Idempotent via the generation bump inside forceCloseAndReconnect.
    forceCloseAndReconnect(event.message || 'socket error')
  }
}

function isCurrentGeneration(generation: number): boolean {
  return generation === state.socketGeneration
}

function tryConstructSocket(url: string): PinnedWebSocket | null {
  const fingerprint = $activeDevice.get().record?.fingerprint
  if (!fingerprint) {
    console.error(
      '[wss.client] openSocket blocked: no paired device fingerprint in $activeDevice',
    )
    $session.setKey('status', 'auth_failed')
    $session.setKey('lastError', 'not paired')
    return null
  }
  try {
    return new PinnedWebSocket(url, { fingerprint })
  } catch (err) {
    console.error('[wss.client] PinnedWebSocket constructor threw:', err)
    $session.setKey('status', 'unreachable')
    $session.setKey(
      'lastError',
      err instanceof Error ? err.message : String(err),
    )
    scheduleReconnect()
    return null
  }
}

function handleOpen(): void {
  console.log('[wss.client] socket open, sending auth')
  send({ op: 'auth', body: { token: state.token ?? '' } })
}

/**
 * Single teardown path for every "this socket is dead" signal:
 * onclose from the underlying socket, onerror from an already-half-
 * dead socket, or a synthesised close from lifecycle / probe code
 * that noticed the socket is a zombie. Bumps the generation so any
 * further callbacks from the doomed socket are ignored, rejects
 * in-flight ops so callers fail fast, and schedules a reconnect
 * unless the disconnect was intentional (user unpair, revoke).
 *
 * Idempotent: safe to call more than once; the generation bump makes
 * subsequent callbacks from the same socket no-ops and the pending-op
 * map is emptied on the first call.
 */
function forceCloseAndReconnect(reason: string): void {
  console.log('[wss.client] forceClose:', reason)
  state.migrating = false
  state.socketGeneration += 1
  try {
    state.socket?.close()
  } catch {
    /* best-effort; a truly dead socket may throw */
  }
  state.socket = null
  clearTimers()
  rejectAllPending(new Error(`connection lost: ${reason}`))
  // Whatever the dead desktop advertised died with it. Keeping it would
  // let a reconnect to an OLDER paired Mac register against a
  // capability the previous one had, and that Mac closes the whole
  // socket on a frame it cannot deserialise.
  clearDesktopPushStatus()
  if (state.intentionallyDisconnected) return
  if ($session.get().status !== 'auth_failed') {
    $session.setKey('status', 'unreachable')
    if (reason) $session.setKey('lastError', reason)
  }
  scheduleReconnect()
}

function handleFrame(raw: string): void {
  // Stamp the receive-side liveness clock BEFORE parsing so even a
  // malformed frame from the desktop still counts as "the peer is
  // alive". Watchdog + probeConnection both key off this timestamp.
  state.lastFrameAt = Date.now()
  let frame: ServerFrame
  try {
    frame = JSON.parse(raw) as ServerFrame
  } catch (err) {
    console.error('[wss.client] failed to parse frame:', err, 'raw:', raw)
    return
  }
  console.log('[wss.client] frame', frame.op)
  dispatchFrame(frame)
}

// fallow-ignore-next-line complexity
function dispatchFrame(frame: ServerFrame): void {
  if (frame.op === 'auth_ok') {
    handleAuthOk(frame.body.device_name)
    return
  }
  if (frame.op === 'auth_fail') {
    handleAuthFail(frame.body.reason)
    return
  }
  if (frame.op === 'projects') {
    // One write, so a subscriber never sees the new tree with the flag still
    // down (or the flag up with the old tree).
    $session.set({
      ...$session.get(),
      projects: frame.body.data,
      projectsLoaded: true,
    })
    return
  }
  if (frame.op === 'snapshot') {
    dispatchSnapshot(frame.body.tab_id, frame.body.seq, frame.body.payload)
    return
  }
  if (frame.op === 'bytes') {
    dispatchBytes(frame.body.tab_id, frame.body.seq, frame.body.data)
    return
  }
  if (frame.op === 'resized') {
    subscriptions
      .get(frame.body.tab_id)
      ?.onResized?.(frame.body.cols, frame.body.rows)
    return
  }
  if (frame.op === 'tab_state') {
    // Parked in a store as well as handed to the subscriber: the status
    // sheet is a different route and never holds a subscription itself.
    noteTabState(frame.body.tab_id, frame.body.state)
    subscriptions.get(frame.body.tab_id)?.onTabState?.(frame.body.state)
    return
  }
  if (frame.op === 'pong') {
    state.pongDeadline = null
    return
  }
  if (frame.op === 'routes') {
    // The desktop's addresses as they are now: a new DHCP address, or
    // Tailscale started after pairing, reaches the paired record here, so
    // no route change ever needs a re-pair.
    void applyDesktopRoutes(frame.body)
    return
  }
  if (frame.op === 'op_error') {
    const pending = pendingOps.get(frame.body.op_id)
    if (pending) {
      clearTimeout(pending.timer)
      pendingOps.delete(frame.body.op_id)
      pending.reject(new Error(frame.body.reason))
    }
    return
  }
  if (frame.op === 'push_status') {
    // Capability advertisement plus the stored preferences. Its arrival
    // is what unblocks registration; see push.register.ts.
    noteDesktopPushStatus({
      supported: frame.body.supported,
      registered: frame.body.registered,
      delaySeconds: frame.body.delay_seconds,
      redactNames: frame.body.redact_names,
      lastError: frame.body.last_error ?? null,
    })
    return
  }
  if (frame.op === 'op_ok') {
    const pending = pendingOps.get(frame.body.op_id)
    if (pending) {
      clearTimeout(pending.timer)
      pendingOps.delete(frame.body.op_id)
      pending.resolve()
    }
  }
}

function dispatchSnapshot(tabId: string, seq: number, payload: string): void {
  const sub = subscriptions.get(tabId)
  if (!sub) return
  sub.lastSeq = seq
  sub.onSnapshot(payload, seq)
}

function dispatchBytes(tabId: string, seq: number, b64: string): void {
  const sub = subscriptions.get(tabId)
  if (!sub) return
  sub.lastSeq = seq
  sub.onBytes(b64, seq)
}

function handleAuthOk(deviceName: string): void {
  state.reconnectAttempts = 0
  state.failedPasses = 0
  state.stopped = false
  state.migrating = false
  // Nothing has been pushed on this connection yet, and what is left over
  // belongs to the previous one, possibly a different desktop entirely.
  clearTabStates()
  $session.set({
    status: 'connected',
    deviceName,
    // The previous connection's tree is kept so the UI does not blank out
    // mid-reconnect, but it is explicitly not this connection's answer yet.
    projects: $session.get().projects,
    projectsLoaded: false,
    lastError: null,
    lastConnectedAt: Date.now(),
    stopped: false,
  })
  // Remember which resolver rung actually worked so the next cold
  // start goes straight to the fast path. Parses out the host+port
  // from the connected URL; import is lazy so the client module has
  // no eager dep on the $activeDevice store.
  if (state.url) {
    const parsed = parseWssHostPort(state.url)
    if (parsed) {
      void import('@/modules/stores/$devices').then((mod) => {
        void mod.updateLastEndpoint(parsed.host, parsed.port)
      })
    }
  }
  startHeartbeat()
  scheduleLanProbe(true)
  // Subscriptions first: flushOutbox only sends into sessions that are
  // subscribed, so replaying them before it is what lets anything through.
  replayOpenSubscriptions()
  flushOutbox()
}

function parseWssHostPort(url: string): { host: string; port: number } | null {
  try {
    const match = url.match(/^wss?:\/\/([^:/]+):(\d+)\//)
    if (!match) return null
    const host = match[1]
    const portRaw = match[2]
    if (host === undefined || portRaw === undefined) return null
    const port = Number.parseInt(portRaw, 10)
    if (!Number.isFinite(port)) return null
    return { host, port }
  } catch {
    return null
  }
}

function replayOpenSubscriptions(): void {
  for (const [tabId, sub] of subscriptions) {
    sendSubscribeOrResume(tabId, sub, 'keep')
  }
}

function handleAuthFail(reason: string): void {
  console.warn('[wss.client] auth failed:', reason)
  // One write, so a subscriber reading the status also sees why: the
  // terminal tells a revoked phone apart from any other refusal.
  $session.set({ ...$session.get(), status: 'auth_failed', lastError: reason })
  state.intentionallyDisconnected = true
  state.socket?.close()
}

function scheduleReconnect(): void {
  if (state.stopped || state.intentionallyDisconnected) return
  if (state.reconnectTimer) clearTimeout(state.reconnectTimer)
  const attempt = state.reconnectAttempts
  const delay = computeBackoffDelay(attempt)
  state.reconnectAttempts += 1
  state.reconnectTimer = setTimeout(() => {
    state.reconnectTimer = null
    void reconnectOnce(attempt)
  }, delay)
}

async function reconnectOnce(attempt: number): Promise<void> {
  if (
    state.intentionallyDisconnected ||
    state.stopped ||
    state.ladderInFlight
  ) {
    return
  }
  const record = $activeDevice.get().record
  if (!record) {
    openSocket()
    return
  }
  // A remembered URL this network cannot use (a LAN address on cellular)
  // goes straight to the ladder instead of spending the backoff on it.
  const usableHere =
    state.url !== null &&
    kindsFor(currentNetwork().kind).includes(routeKind(state.url, record))
  if (state.url !== null && !shouldWalkLadder(attempt, true, usableHere)) {
    openSocket()
    return
  }
  await autoConnect(record)
}

function startHeartbeat(): void {
  clearTimers()
  state.heartbeatTimer = setInterval(
    heartbeatAndWatchdogTick,
    HEARTBEAT_INTERVAL_MS,
  )
}

/**
 * Runs once per HEARTBEAT_INTERVAL_MS. Combines two liveness checks:
 *
 * - Heartbeat (send-side): fire a ping, expect a pong within
 *   PONG_TIMEOUT_MS. Detects "server never replied to us".
 * - Watchdog (receive-side): if we haven't seen ANY inbound frame in
 *   FRAME_STALE_MS, the peer went silent. Detects "server stopped
 *   saying anything at all, including broadcasts we should be seeing".
 *
 * Different failure modes, different latencies, both worth catching.
 */
function heartbeatAndWatchdogTick(): void {
  if (state.socket?.readyState !== PinnedWebSocket.OPEN) return
  const last = state.lastFrameAt
  if (last !== null && Date.now() - last > FRAME_STALE_MS) {
    forceCloseAndReconnect(
      `no frames for ${Math.round((Date.now() - last) / 1000)}s`,
    )
    return
  }
  send({ op: 'ping' })
  updatePongDeadline()
}

function updatePongDeadline(): void {
  if (state.pongDeadline === null) {
    state.pongDeadline = Date.now() + PONG_TIMEOUT_MS
    return
  }
  if (Date.now() > state.pongDeadline) {
    forceCloseAndReconnect('pong deadline exceeded')
  }
}

/**
 * Active liveness check for lifecycle events (app foreground, network
 * transition). Sends a ping and polls lastFrameAt for up to
 * PROBE_TIMEOUT_MS looking for ANY inbound frame. Returns 'alive' if
 * we saw one, 'dead' otherwise.
 *
 * Callers (lifecycle.ts) reconnect on 'dead'. Concurrent probes short-
 * circuit to 'alive' rather than stacking pings.
 */
export async function probeConnection(): Promise<'alive' | 'dead'> {
  if (state.socket?.readyState !== PinnedWebSocket.OPEN) return 'dead'
  if (state.probing) return 'alive'
  state.probing = true
  const before = state.lastFrameAt ?? 0
  send({ op: 'ping' })
  const startedAt = Date.now()
  try {
    while (Date.now() - startedAt < PROBE_TIMEOUT_MS) {
      if ((state.lastFrameAt ?? 0) > before) return 'alive'
      await new Promise((r) => setTimeout(r, PROBE_POLL_MS))
    }
    return 'dead'
  } finally {
    state.probing = false
  }
}

/**
 * Public entry point for lifecycle.ts to force-close a suspected-dead
 * socket. Thin wrapper around the internal helper; keeps the export
 * surface intentional so callers can't accidentally invoke the raw
 * internals.
 */
export function forceCloseFromLifecycle(reason: string): void {
  forceCloseAndReconnect(reason)
}

function clearTimers(): void {
  if (state.reconnectTimer) clearTimeout(state.reconnectTimer)
  if (state.heartbeatTimer) clearInterval(state.heartbeatTimer)
  if (state.upgradeTimer) clearTimeout(state.upgradeTimer)
  state.reconnectTimer = null
  state.heartbeatTimer = null
  state.upgradeTimer = null
  state.pongDeadline = null
}
