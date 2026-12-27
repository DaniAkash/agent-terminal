import type { NetInfoState } from '@react-native-community/netinfo'
import NetInfo from '@react-native-community/netinfo'
import type { AppStateStatus } from 'react-native'
import { AppState } from 'react-native'
import type { DeviceRecord } from '@/modules/stores/$devices'
import { $activeDevice } from '@/modules/stores/$devices'
import { $session } from '@/modules/stores/$session'
import {
  forceCloseFromLifecycle,
  migrateRoute,
  probeConnection,
  reclaimTabSubscriptions,
  reconnectFresh,
  releaseTabSubscriptions,
} from './client'
import {
  classifyAppStateTransition,
  classifyNetInfoChange,
  decideForegroundAction,
  decideForegroundReattach,
  executeForegroundAction,
  executeNetInfoAction,
  type LifecycleDeps,
  netContextFromNetInfo,
  type SessionStatusHint,
  toAppStateStatus,
} from './lifecycle.helpers'
import { currentNetwork, setCurrentNetwork } from './net-context'

/**
 * Real production side-effect wiring. Static per module load: the
 * executors are stateless, so a single frozen deps object is safe to
 * share across every handler invocation.
 */
const deps: LifecycleDeps<DeviceRecord> = {
  // Every reconnect these listeners start gets a fresh give-up window: a
  // network change or coming back to the app is a new chance to reach the
  // desktop, even after the client stopped retrying.
  autoConnect: reconnectFresh,
  probeConnection,
  forceClose: forceCloseFromLifecycle,
  migrate: migrateRoute,
}

let initialized = false
let currentAppState: AppStateStatus = toAppStateStatus(AppState.currentState)
let backgroundedAt: number | null = null
let appStateSub: { remove: () => void } | null = null
let netInfoUnsub: (() => void) | null = null

/**
 * Attach AppState + NetInfo listeners that keep the WSS client honest
 * about the mobile lifecycle:
 *
 * - Foreground after a short background: probe the socket. Reconnect
 *   only if the probe fails.
 * - Foreground after a long background: reconnect unconditionally.
 * - No network: force-close so the reconnect ladder can start the
 *   instant a network comes back.
 * - Network moved (Wi-Fi to cellular, another Wi-Fi) while connected:
 *   re-choose the route, preferring the LAN on Wi-Fi and Tailscale on
 *   cellular, without dropping the sessions.
 * - Any network while unreachable or stopped: start again.
 *
 * Every decision routes through the pure helpers in
 * `lifecycle.helpers.ts`; this file is the thin shell that wires the
 * side effects (autoConnect / probeConnection / forceCloseFromLifecycle)
 * to the classified events.
 *
 * Idempotent: safe to call multiple times, only wires once.
 */
export function initLifecycleWiring(): void {
  if (initialized) return
  initialized = true
  currentAppState = toAppStateStatus(AppState.currentState)
  appStateSub = AppState.addEventListener('change', handleAppStateChange)
  netInfoUnsub = NetInfo.addEventListener(handleNetInfoChange)
}

/** Test / hot-reload seam: detaches both listeners. */
export function resetLifecycleWiring(): void {
  appStateSub?.remove()
  netInfoUnsub?.()
  appStateSub = null
  netInfoUnsub = null
  backgroundedAt = null
  initialized = false
}

function handleAppStateChange(next: AppStateStatus): void {
  const transition = classifyAppStateTransition(currentAppState, next)
  currentAppState = next
  if (transition === 'background') {
    backgroundedAt = Date.now()
    console.log('[wss.lifecycle] backgrounded')
    // Giving the terminal width back. The desktop moves it only when
    // another client claims it, so a phone in a pocket would otherwise
    // keep a 57 column grid on a screen nobody is looking at; detaching
    // leaves the desktop as the only client to size for.
    releaseTabSubscriptions()
    return
  }
  if (transition === 'foreground') {
    const elapsed = backgroundedAt ? Date.now() - backgroundedAt : 0
    backgroundedAt = null
    console.log(`[wss.lifecycle] foregrounded after ${elapsed} ms`)
    handleForegroundResume(elapsed).catch((err) => {
      console.error('[wss.lifecycle] foreground resume failed:', err)
    })
  }
}

async function handleForegroundResume(elapsedMs: number): Promise<void> {
  const record = $activeDevice.get().record
  const status = $session.get().status as SessionStatusHint
  const action = decideForegroundAction(elapsedMs, status, record !== null)
  console.log('[wss.lifecycle] resume action:', action, { elapsedMs, status })
  const outcome = await executeForegroundAction(action, record, deps)
  if (decideForegroundReattach(outcome) === 'reclaim') {
    reclaimTabSubscriptions()
  }
}

function handleNetInfoChange(net: NetInfoState): void {
  const record = $activeDevice.get().record
  const status = $session.get().status as SessionStatusHint
  const prev = currentNetwork()
  const next = netContextFromNetInfo(net)
  setCurrentNetwork(next)
  const action = classifyNetInfoChange(
    prev,
    next,
    net.isInternetReachable,
    status,
    record !== null,
  )
  if (action !== 'skip') {
    console.log('[wss.lifecycle] net action:', action, { network: next.kind })
  }
  executeNetInfoAction(action, record, deps)
}
