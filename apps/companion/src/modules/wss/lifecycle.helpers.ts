/**
 * Pure decision helpers for the AppState + NetInfo listeners in
 * lifecycle.ts. Extracting the branchy logic here keeps the async
 * shells thin (one switch each) and lets us unit-test the decisions
 * without mocking AppState / NetInfo.
 */

import type { AppStateStatus } from 'react-native'
import type { NetworkKind } from './route-policy.helpers'

/**
 * Backgrounds shorter than this are trusted: the socket often survives
 * a quick app switch. Longer backgrounds burn the socket preemptively
 * because iOS starts suspending sockets in the first minute or so.
 */
export const TRUSTED_BACKGROUND_MS = 60_000

/**
 * Every value the AppState status union admits, keyed by itself so the
 * lookup narrows without a cast.
 */
const APP_STATE_STATUSES: Record<string, AppStateStatus | undefined> = {
  active: 'active',
  background: 'background',
  inactive: 'inactive',
  extension: 'extension',
  unknown: 'unknown',
}

/**
 * Narrow what `AppState.currentState` now admits.
 *
 * React Native 0.88 moved AppState onto generated types, where
 * `currentState` is declared `null | undefined | string` rather than the
 * status union. That is the more honest signature, because the value
 * really is absent before the native module has reported. "unknown" is
 * the union's own name for that case, so nothing is invented here.
 */
export function toAppStateStatus(
  value: string | null | undefined,
): AppStateStatus {
  return (value != null && APP_STATE_STATUSES[value]) || 'unknown'
}

export type AppStateTransition = 'foreground' | 'background' | 'none'

/** Classify an AppState transition into one of the three we care about. */
export function classifyAppStateTransition(
  prev: AppStateStatus,
  next: AppStateStatus,
): AppStateTransition {
  const isBackgroundish = (s: AppStateStatus): boolean =>
    s === 'background' || s === 'inactive'
  if (prev === 'active' && isBackgroundish(next)) return 'background'
  if (isBackgroundish(prev) && next === 'active') return 'foreground'
  return 'none'
}

export type SessionStatusHint =
  | 'connected'
  | 'connecting'
  | 'unreachable'
  | 'auth_failed'
  | 'disconnected'
  | 'user_disconnected'

export type ForegroundAction = 'skip' | 'probe' | 'reconnect'

/**
 * Decide what to do when the app comes back to the foreground.
 *
 * - No paired device -> nothing to do, skip.
 * - The person tapped Disconnect -> coming back is not a request to
 *   reconnect, skip.
 * - Already reconnecting -> let the ladder finish, skip.
 * - Long background OR was already offline -> reconnect.
 * - Otherwise (short background AND we think we're connected) -> probe.
 */
export function decideForegroundAction(
  elapsedMs: number,
  status: SessionStatusHint,
  hasRecord: boolean,
): ForegroundAction {
  if (!hasRecord) return 'skip'
  if (status === 'user_disconnected') return 'skip'
  if (status === 'connecting') return 'skip'
  if (elapsedMs > TRUSTED_BACKGROUND_MS) return 'reconnect'
  if (status !== 'connected') return 'reconnect'
  return 'probe'
}

/** Minimal shape of a NetInfoState we care about for lifecycle decisions. */
export interface NetInfoLike {
  type?: string
  isConnected?: boolean | null
  isInternetReachable: boolean | null
  details?: unknown
}

/**
 * The network as routing sees it: which kind it is, and a key that changes
 * when the phone moves to a different network of the same kind (another
 * Wi-Fi, a new address after DHCP), so that hop also re-chooses a route.
 */
export interface NetContext {
  kind: NetworkKind
  key: string
}

export const UNKNOWN_NET: NetContext = { kind: 'unknown', key: 'unknown' }

function detailString(details: unknown, field: string): string {
  if (!details || typeof details !== 'object') return ''
  const value = (details as Record<string, unknown>)[field]
  return typeof value === 'string' ? value : ''
}

/**
 * Map a NetInfo state onto a routing context.
 *
 * `vpn` (Tailscale itself on some Android versions) and ethernet map to
 * `other`, which routes like Wi-Fi: the underlying network is unknown, so
 * the LAN is tried first and Tailscale after it.
 */
export function netContextFromNetInfo(net: NetInfoLike): NetContext {
  if (net.isConnected === false || net.type === 'none') {
    return { kind: 'none', key: 'none' }
  }
  const type = net.type ?? 'unknown'
  const kind: NetworkKind =
    type === 'wifi'
      ? 'wifi'
      : type === 'cellular'
        ? 'cellular'
        : type === 'unknown'
          ? 'unknown'
          : 'other'
  const address = detailString(net.details, 'ipAddress')
  const ssid = detailString(net.details, 'ssid')
  return { kind, key: `${type}:${address}:${ssid}` }
}

export type NetInfoAction = 'skip' | 'force-close' | 'reconnect' | 'migrate'

/**
 * Side-effect deps executeForegroundAction and executeNetInfoAction
 * dispatch to. Real production wiring passes the real client.ts
 * exports; tests pass fakes that record what got called.
 */
export interface LifecycleDeps<TRecord> {
  autoConnect: (record: TRecord) => Promise<unknown>
  probeConnection: () => Promise<'alive' | 'dead'>
  forceClose: (reason: string) => void
  /** Re-choose the route for a connection that is up, after the network moved. */
  migrate: (record: TRecord) => Promise<unknown>
}

/**
 * What a foreground actually did to the connection, which is not the
 * same question as what it set out to do: a probe that comes back dead
 * reconnects.
 */
export type ForegroundOutcome = 'skipped' | 'alive' | 'reconnected'

/**
 * Execute the foreground action chosen by decideForegroundAction. Pure
 * with respect to deps: does not touch $activeDevice / $session / imports
 * itself; everything flows in through the deps arg. Kept here (rather
 * than as another switch in lifecycle.ts) so the branching is unit-
 * testable without mocking react-native.
 */
export async function executeForegroundAction<TRecord>(
  action: ForegroundAction,
  record: TRecord | null,
  deps: LifecycleDeps<TRecord>,
): Promise<ForegroundOutcome> {
  if (action === 'skip' || record === null) return 'skipped'
  if (action === 'reconnect') {
    await deps.autoConnect(record)
    return 'reconnected'
  }
  // action === 'probe'
  const verdict = await deps.probeConnection()
  if (verdict === 'dead') {
    await deps.autoConnect(record)
    return 'reconnected'
  }
  return 'alive'
}

export type ReattachAction = 'reclaim' | 'skip'

/**
 * Whether coming back to the foreground has to re-attach the open
 * sessions by hand.
 *
 * Only a socket that survived the background needs it. A reconnect
 * replays every registration as part of its own handshake, so asking
 * again would buy a second snapshot and nothing else, and a foreground
 * that did nothing at all has nothing attached to re-attach.
 */
export function decideForegroundReattach(
  outcome: ForegroundOutcome,
): ReattachAction {
  return outcome === 'alive' ? 'reclaim' : 'skip'
}

/**
 * Whether a session coming into view should claim the terminal width.
 *
 * The desktop gives the width to whichever surface declared last, so
 * looking at a session on the phone has to say so. Navigation focus also
 * fires on the way into the background, where claiming would hand the
 * grid to a screen nobody is looking at.
 */
export function shouldClaimOnFocus(appState: AppStateStatus): boolean {
  return appState === 'active'
}

/** Same shape as executeForegroundAction, for the NetInfo path. */
export function executeNetInfoAction<TRecord>(
  action: NetInfoAction,
  record: TRecord | null,
  deps: LifecycleDeps<TRecord>,
): void {
  if (action === 'force-close') {
    deps.forceClose('network unreachable')
    return
  }
  if (action === 'reconnect' && record !== null) {
    deps.autoConnect(record).catch((err: unknown) => {
      console.error('[wss.lifecycle] autoConnect from NetInfo failed:', err)
    })
    return
  }
  if (action === 'migrate' && record !== null) {
    deps.migrate(record).catch((err: unknown) => {
      console.error('[wss.lifecycle] route migration failed:', err)
    })
  }
}

/**
 * Decide what to do on a NetInfo change.
 *
 * - No network at all while connected: close now, so the reconnect path
 *   can start the instant a network comes back. A Wi-Fi without internet
 *   is not "no network": the desktop on the same LAN is still there.
 * - The network moved (Wi-Fi to cellular, another Wi-Fi, a new address)
 *   while connected: re-choose the route.
 * - Any network while unreachable (retrying or stopped) and paired:
 *   reconnect, with a fresh give-up window. Also when the network merely
 *   became reachable again without moving.
 * - Otherwise nothing: a ladder already running finishes on its own, and
 *   a user who chose Disconnect stays disconnected.
 */
export function classifyNetInfoChange(
  prev: NetContext,
  next: NetContext,
  reachable: boolean | null,
  status: SessionStatusHint,
  hasRecord: boolean,
): NetInfoAction {
  if (!hasRecord) return 'skip'
  const moved = prev.key !== next.key
  if (status === 'connected') {
    if (next.kind === 'none') return 'force-close'
    return moved ? 'migrate' : 'skip'
  }
  if (status === 'unreachable' && next.kind !== 'none') {
    if (moved || reachable === true) return 'reconnect'
  }
  return 'skip'
}
