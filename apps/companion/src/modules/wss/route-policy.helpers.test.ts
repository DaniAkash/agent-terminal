import { describe, expect, it } from 'bun:test'
import type { DeviceRecord } from '@/modules/stores/$devices'
import {
  isTailnetIp,
  localCandidates,
  routeCandidates,
  routeKind,
} from './route-policy.helpers'

function record(overrides: Partial<DeviceRecord> = {}): DeviceRecord {
  return {
    token: 't',
    deviceId: 'd',
    host: 'mac.local',
    tailscaleHost: 'mac.tail1234.ts.net',
    ips: ['192.168.1.42', '100.101.102.103'],
    port: 47823,
    fingerprint: 'AB:CD',
    deviceHint: 'Desktop',
    lastIp: null,
    lastPort: null,
    ...overrides,
  }
}

const url = (host: string, port = 47823) => `wss://${host}:${port}/stream`

describe('isTailnetIp', () => {
  it('matches the 100.64.0.0/10 range only', () => {
    expect(isTailnetIp('100.64.0.1')).toBe(true)
    expect(isTailnetIp('100.127.255.254')).toBe(true)
    expect(isTailnetIp('100.63.0.1')).toBe(false)
    expect(isTailnetIp('100.128.0.1')).toBe(false)
    expect(isTailnetIp('192.168.1.42')).toBe(false)
    expect(isTailnetIp('mac.local')).toBe(false)
  })
})

describe('routeCandidates on Wi-Fi', () => {
  it('tries the LAN IP, then .local, then Tailscale on the cached port first', () => {
    const list = routeCandidates(record(), 'wifi')
    expect(list.slice(0, 4)).toEqual([
      url('192.168.1.42'),
      url('mac.local'),
      url('mac.tail1234.ts.net'),
      url('100.101.102.103'),
    ])
  })

  it('does not let a cached Tailscale win lead the list at home', () => {
    const list = routeCandidates(
      record({ lastIp: 'mac.tail1234.ts.net', lastPort: 47823 }),
      'wifi',
    )
    expect(list[0]).toBe(url('192.168.1.42'))
    expect(routeKind(list[0] ?? '', record())).toBe('lan')
  })

  it('puts a cached LAN address first within the LAN group', () => {
    const list = routeCandidates(
      record({
        ips: ['10.0.0.7', '192.168.1.42', '100.101.102.103'],
        lastIp: '192.168.1.42',
      }),
      'wifi',
    )
    expect(list.slice(0, 2)).toEqual([url('192.168.1.42'), url('10.0.0.7')])
  })

  it('tries every route on the cached port before other ports', () => {
    const list = routeCandidates(record({ lastPort: 28617 }), 'wifi')
    expect(list.slice(0, 4).every((u) => u.includes(':28617/'))).toBe(true)
    expect(list).toContain(url('192.168.1.42', 47823))
    expect(new Set(list).size).toBe(list.length)
  })
})

describe('routeCandidates on cellular', () => {
  it('skips every LAN and .local route', () => {
    const list = routeCandidates(record(), 'cellular')
    expect(list.length).toBeGreaterThan(0)
    expect(list.every((u) => routeKind(u, record()) === 'tailnet')).toBe(true)
    expect(list[0]).toBe(url('mac.tail1234.ts.net'))
  })

  it('has nothing to try for a desktop without Tailscale', () => {
    const { tailscaleHost: _dropped, ...noTailscale } = record()
    const list = routeCandidates(
      { ...noTailscale, ips: ['192.168.1.42'] },
      'cellular',
    )
    expect(list).toEqual([])
  })
})

describe('routeCandidates with no network', () => {
  it('returns nothing so the client can stop at once', () => {
    expect(routeCandidates(record(), 'none')).toEqual([])
  })
})

describe('routeCandidates before NetInfo reports', () => {
  it('routes like Wi-Fi', () => {
    expect(routeCandidates(record(), 'unknown')).toEqual(
      routeCandidates(record(), 'wifi'),
    )
  })
})

describe('routeKind', () => {
  it('classifies each kind of host', () => {
    const r = record()
    expect(routeKind(url('192.168.1.42'), r)).toBe('lan')
    expect(routeKind(url('mac.local'), r)).toBe('local')
    expect(routeKind(url('mac.tail1234.ts.net'), r)).toBe('tailnet')
    expect(routeKind(url('100.101.102.103'), r)).toBe('tailnet')
  })
})

describe('localCandidates', () => {
  it('lists only non Tailscale routes for the upgrade probe', () => {
    const list = localCandidates(record(), 'wifi')
    expect(list[0]).toBe(url('192.168.1.42'))
    expect(list.some((u) => routeKind(u, record()) === 'tailnet')).toBe(false)
  })
})
