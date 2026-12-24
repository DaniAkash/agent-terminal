/**
 * Pure decision helpers for the AppState + NetInfo listeners in
 * lifecycle.ts. Extracting the branchy logic here keeps the async
 * shells thin (one switch each) and lets us unit-test the decisions
 * without mocking AppState / NetInfo.
 */

import type { AppStateStatus } from 'react-native'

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
  | 'stopped'

export type ForegroundAction = 'skip' | 'probe' | 'reconnect'

/**
 * Where the Reconnecting clock should stand when the app returns to the
 * foreground. Time spent in the background is not time the app spent
 * trying, so a connection that is still down starts its 30 s again
 * instead of coming back already Unreachable.
 */
export function resumedDownSince(
  downSince: number | null,
  status: SessionStatusHint,
  now: number,
): number | null {
  if (downSince === null || status === 'connected') return downSince
  return now
}

/**
 * Decide what to do when the app comes back to the foreground.
 *
 * - No paired device -> nothing to do, skip.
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
  if (status === 'connecting') return 'skip'
  // The person disconnected on purpose; coming back to the app is not a
  // request to reconnect.
  if (status === 'stopped') return 'skip'
  if (elapsedMs > TRUSTED_BACKGROUND_MS) return 'reconnect'
  if (status !== 'connected') return 'reconnect'
  return 'probe'
}

/** Minimal shape of a NetInfoState we care about for lifecycle decisions. */
export interface NetInfoLike {
  isInternetReachable: boolean | null
}

export type NetInfoAction = 'skip' | 'force-close' | 'reconnect'

/**
 * Side-effect deps executeForegroundAction and executeNetInfoAction
 * dispatch to. Real production wiring passes the real client.ts
 * exports; tests pass fakes that record what got called.
 */
export interface LifecycleDeps<TRecord> {
  autoConnect: (record: TRecord) => Promise<void>
  probeConnection: () => Promise<'alive' | 'dead'>
  forceClose: (reason: string) => void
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
  }
}

/**
 * Decide what to do on a NetInfo change.
 *
 * - isInternetReachable=false while we think we're connected -> close;
 *   the socket is guaranteed dead once the network says so and closing
 *   now lets the reconnect ladder be ready the instant we're back.
 * - isInternetReachable=true while we're unreachable AND paired ->
 *   reconnect. This is the "network came back" case.
 * - null (unknown, common during Android boot) -> skip.
 */
export function classifyNetInfoChange(
  net: NetInfoLike,
  status: SessionStatusHint,
  hasRecord: boolean,
): NetInfoAction {
  if (net.isInternetReachable === false && status === 'connected') {
    return 'force-close'
  }
  if (
    net.isInternetReachable === true &&
    status === 'unreachable' &&
    hasRecord
  ) {
    return 'reconnect'
  }
  return 'skip'
}
