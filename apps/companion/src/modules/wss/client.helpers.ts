// First two attempts fire fast so a foreground / network-transition
// resume feels instant. From attempt 2 onward we fall into exponential
// backoff so a genuinely-down desktop doesn't get hammered.
const FAST_ATTEMPT_DELAYS_MS = [250, 500] as const
const BACKOFF_MIN_MS = 1_000
const BACKOFF_MAX_MS = 30_000
const JITTER_MAX_MS = 250

/**
 * Same-URL reconnects to try before walking the device's full resolver
 * ladder. The URL that last worked can stop existing while the phone
 * stays on the same network (Tailscale switched off at home), and the
 * ladder is the only path that reaches the `.local` name and LAN IPs.
 */
export const SAME_URL_RETRIES_BEFORE_LADDER = 2

/**
 * Whether reconnect attempt N (0-indexed) should walk the full ladder.
 *
 * Straight away when the URL that last worked is not a route this network
 * can use (a LAN address after the phone left Wi-Fi): retrying it would
 * only burn the backoff on something that cannot answer.
 */
export function shouldWalkLadder(
  attempt: number,
  hasDevice: boolean,
  urlUsableHere = true,
): boolean {
  if (!hasDevice) return false
  if (!urlUsableHere) return true
  return attempt >= SAME_URL_RETRIES_BEFORE_LADDER
}

/**
 * Full passes over every route that may fail in a row before the client
 * stops retrying. Two passes at two seconds per probe is roughly 20 to 30
 * seconds for a desktop with a LAN address, a `.local` name and Tailscale,
 * long enough to ride out a network handover and short enough that someone
 * with no route sees why instead of a spinner.
 */
export const FAILED_PASSES_BEFORE_STOP = 2

/**
 * Whether to stop retrying after a failed pass. An empty route list (no
 * network, or cellular with a desktop that has no Tailscale) stops at once:
 * there is nothing a retry could reach.
 */
export function shouldStopRetrying(
  failedPasses: number,
  routeCount: number,
): boolean {
  if (routeCount === 0) return true
  return failedPasses >= FAILED_PASSES_BEFORE_STOP
}

const LAN_PROBE_DELAYS_MS = [15_000, 30_000, 60_000] as const
const LAN_PROBE_MAX_MS = 120_000

/**
 * Delay before LAN probe N (0-indexed) while connected over Tailscale on a
 * network that may have a local path. Quick at first, because coming home
 * is the common case, then every two minutes so a phone on someone else's
 * Wi-Fi does not probe forever at a high rate.
 */
export function lanProbeDelay(probe: number): number {
  return LAN_PROBE_DELAYS_MS[probe] ?? LAN_PROBE_MAX_MS
}

/** Whether to look for a LAN route while connected over `routeKind`. */
export function shouldProbeForLan(
  routeKind: 'lan' | 'local' | 'tailnet',
  network: 'wifi' | 'cellular' | 'none' | 'other' | 'unknown',
  localRouteCount: number,
): boolean {
  if (routeKind !== 'tailnet' || localRouteCount === 0) return false
  return network === 'wifi' || network === 'other' || network === 'unknown'
}

/** What the client says when it stops retrying. Follows the app copy rules. */
export function stoppedMessage(offline: boolean): string {
  return offline
    ? 'This phone is offline. It reconnects by itself when a network is back.'
    : 'Join the same Wi-Fi as your Mac, or turn on Tailscale on both devices.'
}

export interface BackoffDeps {
  /** Injected for tests. Defaults to `Math.random`. */
  random?: () => number
}

/**
 * Delay before reconnect attempt N (0-indexed). Layered:
 *
 * - Attempt 0: 250 ms
 * - Attempt 1: 500 ms
 * - Attempt 2+: 1000 * 2^(attempt - 2), capped at 30 s, plus 0-249 ms
 *   of jitter to avoid thundering-herd when multiple mobile clients wake
 *   from a shared "Wi-Fi came back" event.
 */
export function computeBackoffDelay(
  attempt: number,
  deps: BackoffDeps = {},
): number {
  const fast = FAST_ATTEMPT_DELAYS_MS[attempt]
  if (fast !== undefined) return fast
  const random = deps.random ?? Math.random
  const exponent = attempt - 2
  const raw = BACKOFF_MIN_MS * 2 ** exponent
  const base = Math.min(raw, BACKOFF_MAX_MS)
  return base + Math.floor(random() * JITTER_MAX_MS)
}

/**
 * What a finished ladder pass means. A pass cut short by an intentional
 * disconnect (unpair, switching desktops) says nothing about reachability,
 * so it must not count toward giving up or paint "Can't reach".
 */
export function ladderPassResult(
  hit: boolean,
  abortedByIntent: boolean,
): 'hit' | 'aborted' | 'failed' {
  if (hit) return 'hit'
  return abortedByIntent ? 'aborted' : 'failed'
}
