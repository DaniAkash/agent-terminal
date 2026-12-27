import { describe, expect, it } from 'bun:test'
import {
  deviceStorageSlug,
  isDeviceRecord,
  isDevicesIndex,
  mergeDesktopRoutes,
  nextActiveId,
  reconcileIndex,
} from './$devices.helpers'

function base() {
  return {
    token: 't',
    deviceId: 'd',
    ips: ['192.168.1.42'],
    port: 47823,
    fingerprint: 'AB',
    deviceHint: 'Desktop',
    lastIp: '192.168.1.42' as string | null,
    lastPort: 47823 as number | null,
  }
}

describe('isDeviceRecord', () => {
  it('accepts a well-formed record', () => {
    expect(isDeviceRecord(base())).toBe(true)
  })

  it('accepts a record with an optional host', () => {
    expect(isDeviceRecord({ ...base(), host: 'x.local' })).toBe(true)
    expect(
      isDeviceRecord({ ...base(), tailscaleHost: 'desk.tail1234.ts.net' }),
    ).toBe(true)
    expect(isDeviceRecord({ ...base(), tailscaleHost: 7 })).toBe(false)
  })

  it('accepts null lastIp / lastPort (fresh pair)', () => {
    expect(isDeviceRecord({ ...base(), lastIp: null, lastPort: null })).toBe(
      true,
    )
  })

  it('rejects non-objects', () => {
    expect(isDeviceRecord(null)).toBe(false)
    expect(isDeviceRecord(undefined)).toBe(false)
    expect(isDeviceRecord('string')).toBe(false)
    expect(isDeviceRecord(42)).toBe(false)
  })

  it('rejects missing required fields', () => {
    const { token: _t, ...noToken } = base()
    expect(isDeviceRecord(noToken)).toBe(false)
    const { deviceId: _d, ...noId } = base()
    expect(isDeviceRecord(noId)).toBe(false)
    const { port: _p, ...noPort } = base()
    expect(isDeviceRecord(noPort)).toBe(false)
  })

  it('rejects empty string ids that would break auth', () => {
    expect(isDeviceRecord({ ...base(), token: '' })).toBe(false)
    expect(isDeviceRecord({ ...base(), deviceId: '' })).toBe(false)
  })

  it('rejects wrong-typed fields', () => {
    expect(isDeviceRecord({ ...base(), port: '47823' })).toBe(false)
    expect(isDeviceRecord({ ...base(), ips: '192.168.1.42' })).toBe(false)
    expect(isDeviceRecord({ ...base(), ips: [1, 2, 3] })).toBe(false)
    expect(isDeviceRecord({ ...base(), fingerprint: null })).toBe(false)
  })

  it('rejects NaN / Infinity ports', () => {
    expect(isDeviceRecord({ ...base(), port: Number.NaN })).toBe(false)
    expect(isDeviceRecord({ ...base(), port: Number.POSITIVE_INFINITY })).toBe(
      false,
    )
  })
})

describe('isDevicesIndex', () => {
  it('accepts a well-formed index', () => {
    expect(isDevicesIndex({ ids: ['a', 'b'], activeId: 'a' })).toBe(true)
    expect(isDevicesIndex({ ids: [], activeId: null })).toBe(true)
  })

  it('rejects shapes that would strand the loader', () => {
    expect(isDevicesIndex(null)).toBe(false)
    expect(isDevicesIndex({ ids: 'a', activeId: null })).toBe(false)
    expect(isDevicesIndex({ ids: [1], activeId: null })).toBe(false)
    expect(isDevicesIndex({ ids: [''], activeId: null })).toBe(false)
    expect(isDevicesIndex({ ids: [], activeId: 7 })).toBe(false)
  })
})

describe('nextActiveId', () => {
  it('keeps the current active when a different device is removed', () => {
    expect(nextActiveId(['a', 'b'], 'b', 'a')).toBe('a')
  })

  it('falls to another paired desktop rather than to nothing', () => {
    expect(nextActiveId(['a', 'b'], 'a', 'a')).toBe('b')
  })

  it('returns null only when the last desktop goes', () => {
    expect(nextActiveId(['a'], 'a', 'a')).toBeNull()
  })
})

describe('reconcileIndex', () => {
  const rec = {
    token: 't',
    deviceId: 'a',
    ips: [],
    port: 1,
    fingerprint: 'f',
    deviceHint: 'h',
    lastIp: null,
    lastPort: null,
  }

  it('drops ids whose record failed to load', () => {
    const out = reconcileIndex(['a', 'ghost'], { a: rec }, 'a')
    expect(out.ids).toEqual(['a'])
    expect(out.activeId).toBe('a')
  })

  it('repoints the active id when it names a missing record', () => {
    const out = reconcileIndex(['ghost', 'a'], { a: rec }, 'ghost')
    expect(out.activeId).toBe('a')
  })

  it('yields no active device when nothing loaded', () => {
    const out = reconcileIndex(['ghost'], {}, 'ghost')
    expect(out.ids).toEqual([])
    expect(out.activeId).toBeNull()
  })
})

describe('deviceStorageSlug', () => {
  it('emits only characters SecureStore accepts in a key', () => {
    // Manual pairing builds ids as `manual:<host>:<port>`; the colons
    // threw on write before this encoding existed.
    const slug = deviceStorageSlug('manual:host.local:8900')
    expect(slug).toMatch(/^[0-9a-f]+$/)
  })

  it('is injective, so two devices cannot share one record', () => {
    expect(deviceStorageSlug('a:b')).not.toBe(deviceStorageSlug('a_b'))
    expect(deviceStorageSlug('ab')).not.toBe(deviceStorageSlug('a:b'))
  })

  it('is stable, so a record is found again on the next boot', () => {
    expect(deviceStorageSlug('qr-device-1')).toBe(
      deviceStorageSlug('qr-device-1'),
    )
  })

  it('handles non-ascii ids without emitting invalid characters', () => {
    expect(deviceStorageSlug('desktop-café')).toMatch(/^[0-9a-f]+$/)
  })
})

describe('mergeDesktopRoutes', () => {
  const base = {
    token: 't',
    deviceId: 'd',
    host: 'mac.local',
    tailscaleHost: 'mac.tail1234.ts.net',
    ips: ['192.168.1.42', '100.101.102.103'],
    port: 47823,
    fingerprint: 'AB:CD',
    deviceHint: 'Desktop',
    lastIp: '192.168.1.42',
    lastPort: 47823,
  }

  it('picks up a new LAN address after a DHCP change', () => {
    const { record, changed } = mergeDesktopRoutes(base, {
      host: 'mac.local',
      tailscale_host: 'mac.tail1234.ts.net',
      ips: ['192.168.1.77', '100.101.102.103'],
      port: 47823,
    })
    expect(changed).toBe(true)
    expect(record.ips).toEqual(['192.168.1.77', '100.101.102.103'])
    expect(record.lastIp).toBe('192.168.1.42')
  })

  it('learns Tailscale started on the desktop after pairing', () => {
    const { tailscaleHost: _dropped, ...rest } = base
    const paired = { ...rest, ips: ['192.168.1.42'] }
    const { record, changed } = mergeDesktopRoutes(paired, {
      host: 'mac.local',
      tailscale_host: 'mac.tail1234.ts.net',
      ips: ['192.168.1.42', '100.101.102.103'],
      port: 47823,
    })
    expect(changed).toBe(true)
    expect(record.tailscaleHost).toBe('mac.tail1234.ts.net')
    expect(record.ips).toContain('100.101.102.103')
  })

  it('keeps Tailscale routes when the desktop reports none (paused on the Mac)', () => {
    const { record } = mergeDesktopRoutes(base, {
      host: 'mac.local',
      ips: ['192.168.1.42'],
      port: 47823,
    })
    expect(record.tailscaleHost).toBe('mac.tail1234.ts.net')
    expect(record.ips).toEqual(['192.168.1.42', '100.101.102.103'])
  })

  it('reports no change when nothing moved', () => {
    const { record, changed } = mergeDesktopRoutes(base, {
      host: 'mac.local',
      tailscale_host: 'mac.tail1234.ts.net',
      ips: ['192.168.1.42', '100.101.102.103'],
      port: 47823,
    })
    expect(changed).toBe(false)
    expect(record).toBe(base)
  })

  it('follows a desktop that rebound to another port', () => {
    const { record } = mergeDesktopRoutes(base, {
      host: 'mac.local',
      tailscale_host: 'mac.tail1234.ts.net',
      ips: ['192.168.1.42', '100.101.102.103'],
      port: 28617,
    })
    expect(record.port).toBe(28617)
  })

  it('still passes the persisted record guard after merging', () => {
    const { record } = mergeDesktopRoutes(base, {
      ips: ['10.0.0.9'],
      port: 47823,
    })
    expect(isDeviceRecord(record)).toBe(true)
  })
})
