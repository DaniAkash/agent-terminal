import { type NetContext, UNKNOWN_NET } from './lifecycle.helpers'

/**
 * The network the phone is on right now, as last reported by NetInfo.
 *
 * Its own module so the client can read it without importing
 * `lifecycle.ts`, which imports the client. Starts as `unknown`, which
 * routes like Wi-Fi, so a cold start before NetInfo reports still tries
 * every route.
 */
let current: NetContext = UNKNOWN_NET

export function currentNetwork(): NetContext {
  return current
}

export function setCurrentNetwork(next: NetContext): void {
  current = next
}
