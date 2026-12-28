import type { DeviceRecord } from '@/modules/stores/$devices.types'

/**
 * Which network the phone is on, as far as routing cares. `other` covers
 * ethernet and anything NetInfo cannot name; it is routed like Wi-Fi
 * because a local path may exist. `unknown` is the state before NetInfo
 * has reported, routed the same way so a cold start still tries every
 * route.
 */
export type NetworkKind = 'wifi' | 'cellular' | 'none' | 'other' | 'unknown'

export type RouteKind = 'lan' | 'local' | 'tailnet'

/** Standardised WSS port trio. Must match Rust `net::STANDARD_PORTS`. */
const STANDARD_PORTS: readonly number[] = [47823, 28617, 39482]

/** Tailscale assigns addresses from the CGNAT range 100.64.0.0/10. */
export function isTailnetIp(host: string): boolean {
  const parts = host.split('.')
  if (parts.length !== 4) return false
  const [a, b] = parts.map((p) => Number.parseInt(p, 10))
  if (a === undefined || b === undefined) return false
  return a === 100 && b >= 64 && b <= 127
}

function isTailnetHost(host: string, record: DeviceRecord): boolean {
  return (
    host === record.tailscaleHost ||
    host.endsWith('.ts.net') ||
    isTailnetIp(host)
  )
}

function hostOf(url: string): string | null {
  const match = url.match(/^wss?:\/\/([^:/]+):\d+\//)
  return match?.[1] ?? null
}

/** What kind of route a candidate URL is, for decisions and status. */
export function routeKind(url: string, record: DeviceRecord): RouteKind {
  const host = hostOf(url)
  if (host === null) return 'lan'
  if (isTailnetHost(host, record)) return 'tailnet'
  if (host === record.host || host.endsWith('.local')) return 'local'
  return 'lan'
}

/** The record's hosts, grouped by route kind, cached host first. */
function routeGroups(record: DeviceRecord): Record<RouteKind, string[]> {
  const lan = record.ips.filter((ip) => !isTailnetIp(ip))
  const tailnet = [
    ...(record.tailscaleHost ? [record.tailscaleHost] : []),
    ...record.ips.filter(isTailnetIp),
  ]
  const local = record.host ? [record.host] : []
  const groups: Record<RouteKind, string[]> = { lan, local, tailnet }
  // The last host that worked leads its own group, never the whole list:
  // a tailnet win at home must not make Tailscale rung 1 on Wi-Fi.
  const cached = record.lastIp
  if (cached) {
    for (const kind of ['lan', 'local', 'tailnet'] as const) {
      const list = groups[kind]
      if (list.includes(cached)) {
        groups[kind] = [cached, ...list.filter((h) => h !== cached)]
      }
    }
  }
  return groups
}

/** The route kinds worth trying on a network, in preference order. */
export function kindsFor(network: NetworkKind): RouteKind[] {
  if (network === 'none') return []
  // Android's app-level DNS does not resolve mDNS names, so raw LAN
  // addresses come before the `.local` name.
  if (network === 'cellular') return ['tailnet']
  return ['lan', 'local', 'tailnet']
}

/**
 * Every `wss://` URL to try for this record on this network, in order.
 *
 * On Wi-Fi (or anything that may have a local path) the LAN comes first,
 * then the `.local` name, then Tailscale. On cellular only Tailscale can
 * reach a desktop on someone's home network, so LAN rungs are skipped
 * rather than spending two seconds each on them. With no network there is
 * nothing to try.
 *
 * The cached port is tried for every route before the other ports of the
 * standard trio, so a desktop that rebooted onto another port is found
 * after the common case, not before it.
 */
export function routeCandidates(
  record: DeviceRecord,
  network: NetworkKind,
): string[] {
  const kinds = kindsFor(network)
  const groups = routeGroups(record)
  const primary = record.lastPort ?? record.port
  const ports = [primary, ...STANDARD_PORTS.filter((p) => p !== primary)]
  const out: string[] = []
  const seen = new Set<string>()
  for (const port of ports) {
    for (const kind of kinds) {
      for (const host of groups[kind]) {
        const url = `wss://${host}:${port}/stream`
        if (seen.has(url)) continue
        seen.add(url)
        out.push(url)
      }
    }
  }
  return out
}

/** Just the routes that do not go through Tailscale, for the upgrade probe. */
export function localCandidates(
  record: DeviceRecord,
  network: NetworkKind,
): string[] {
  return routeCandidates(record, network).filter(
    (url) => routeKind(url, record) !== 'tailnet',
  )
}
