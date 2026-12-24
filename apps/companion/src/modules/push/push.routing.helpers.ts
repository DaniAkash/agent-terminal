import type { DevicesState } from '@/modules/stores/$devices.types'
import type { Digest } from './push.sign.helpers'
import { canonical, signWith, timingSafeEqual } from './push.sign.helpers'
import { type PushData, pushDataSchema, type RouteDecision } from './push.types'

/**
 * Payload shapes this build can verify and route. v1 stays accepted
 * indefinitely: a Mac on an older desktop build signs nothing else, and
 * refusing it would silence push for every un-updated pairing.
 */
const SUPPORTED_VERSIONS = new Set([1, 2])

/**
 * Where a tapped notification should take the user, or why it should
 * not take them anywhere.
 *
 * Async because `expo-crypto`'s digest API is promise-based, so the
 * signature cannot be checked synchronously. Both callers already
 * await: the cold-start path awaits `getLastNotificationResponseAsync`
 * and the warm path is a listener, so this adds no new ordering risk.
 */
export async function decideRoute(
  raw: unknown,
  devices: DevicesState,
  keyFor: (deviceId: string) => Promise<string | null>,
  digest: Digest,
): Promise<RouteDecision> {
  // Version first, so a future payload shape reports as unsupported
  // rather than malformed and the log says something useful.
  if (
    typeof raw === 'object' &&
    raw !== null &&
    'v' in raw &&
    !SUPPORTED_VERSIONS.has((raw as { v: unknown }).v as number)
  ) {
    return { kind: 'ignore', reason: 'unsupported-version' }
  }

  const parsed = pushDataSchema.safeParse(raw)
  if (!parsed.success) return { kind: 'ignore', reason: 'malformed' }
  const data: PushData = parsed.data

  // Cold start: a tap launched the app and `$devices` has not hydrated
  // from SecureStore yet. Routing against an empty map would silently
  // drop a valid tap, on the single most common path for this feature,
  // so park it for the resolver to replay.
  if (!devices.loaded) return { kind: 'park', data }

  const record = devices.byId[data.deviceId]
  if (!record) return { kind: 'ignore', reason: 'unknown-device' }

  // Verified after the device lookup, because the key IS that device's
  // pairing secret.
  const key = await keyFor(data.deviceId)
  if (!key) return { kind: 'ignore', reason: 'unknown-device' }
  const expected = await signWith(digest, key, canonical(data))
  if (!timingSafeEqual(data.sig, expected)) {
    return { kind: 'ignore', reason: 'bad-signature' }
  }

  return {
    kind: 'route',
    deviceId: data.deviceId,
    // The desktop already stripped the project prefix, so this matches
    // what `/tab/[projectId]/[tabId]` expects without further work.
    href: `/tab/${data.projectId}/${data.tabId}`,
    // The notification can come from a desktop that is not the one
    // currently selected. Switching first is what keeps the tab route
    // from resolving against the wrong desktop's project list.
    switchDesktop: data.deviceId !== devices.activeId,
  }
}

/**
 * Whether a push that arrived while the app is in the foreground should
 * be shown at all. A banner over the very screen it is about is noise.
 *
 * `null` is a payload that did not parse, and it is suppressed rather
 * than shown. Nothing can be done with it: a tap cannot route anywhere,
 * so presenting it offers the user a banner that does nothing. It is
 * also the only unsigned shape that reaches this far, and the
 * foreground is the one place the app, rather than the OS, decides
 * whether to draw it.
 */
export function shouldPresentInForeground(
  data: PushData | null,
  activeDeviceId: string | null,
  visibleTabId: string | null,
): boolean {
  if (!data) return false
  const sameDesktop = data.deviceId === activeDeviceId
  const sameTab = visibleTabId === `${data.projectId}:${data.tabId}`
  return !(sameDesktop && sameTab)
}
