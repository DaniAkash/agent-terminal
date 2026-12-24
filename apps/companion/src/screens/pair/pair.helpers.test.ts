import { describe, expect, it } from 'bun:test'
import {
  buildPairingAttemptUrls,
  formatFingerprintForVisualCompare,
  pairingRefusal,
  pairingUrlHost,
  parsePairingCodeFrame,
  parsePairingCompleteFrame,
  parsePairingQr,
  shouldOfferPush,
} from './pair.helpers'

describe('parsePairingQr', () => {
  const validPayload = {
    v: 1,
    host: 'danis-macbook.local',
    ips: ['192.168.1.42'],
    port: 47823,
    fingerprint: 'AB:CD:EF:12:34:56:78:90:AB:CD:EF:12:34:56:78:90',
    pairing_token: '550e8400-e29b-41d4-a716-446655440000',
    device_hint: "Dani's MacBook Pro",
  }

  it('parses a well-formed JSON QR', () => {
    const parsed = parsePairingQr(JSON.stringify(validPayload))
    expect(parsed).not.toBeNull()
    expect(parsed?.pairing_token).toBe(validPayload.pairing_token)
    expect(parsed?.ips).toEqual(['192.168.1.42'])
  })

  it('accepts a payload without the optional host', () => {
    const { host: _drop, ...noHost } = validPayload
    const parsed = parsePairingQr(JSON.stringify(noHost))
    expect(parsed).not.toBeNull()
    expect(parsed?.host).toBeUndefined()
  })

  it('rejects a payload with the wrong version', () => {
    const bad = { ...validPayload, v: 2 }
    expect(parsePairingQr(JSON.stringify(bad))).toBeNull()
  })

  it('rejects a payload with a missing required field', () => {
    const bad = { ...validPayload, pairing_token: undefined }
    expect(parsePairingQr(JSON.stringify(bad))).toBeNull()
  })

  it('rejects arbitrary strings', () => {
    expect(parsePairingQr('')).toBeNull()
    expect(parsePairingQr('   ')).toBeNull()
    expect(parsePairingQr('not-json')).toBeNull()
    expect(parsePairingQr('{"unrelated": true}')).toBeNull()
  })

  it('accepts a base64-encoded JSON payload as a fallback', () => {
    const b64 = globalThis.btoa?.(JSON.stringify(validPayload))
    if (!b64) return // no btoa in this runtime; the code path is best-effort
    const parsed = parsePairingQr(b64)
    expect(parsed).not.toBeNull()
    expect(parsed?.pairing_token).toBe(validPayload.pairing_token)
  })
})

describe('buildPairingAttemptUrls', () => {
  const base = {
    v: 1,
    ips: ['192.168.1.42', '10.0.0.7'],
    port: 47823,
    fingerprint: 'AB',
    pairing_token: 'p',
    device_hint: 'D',
  }

  it('prefers .local host first when the QR carries one', () => {
    const urls = buildPairingAttemptUrls({
      ...base,
      host: 'danis-macbook.local',
    })
    expect(urls).toEqual([
      'wss://danis-macbook.local:47823/stream',
      'wss://192.168.1.42:47823/stream',
      'wss://10.0.0.7:47823/stream',
    ])
  })

  it('falls back to IP-only when no host is present', () => {
    const urls = buildPairingAttemptUrls(base)
    expect(urls).toEqual([
      'wss://192.168.1.42:47823/stream',
      'wss://10.0.0.7:47823/stream',
    ])
  })

  it('tries the Tailscale name first, then the .local name, then the IPs', () => {
    const urls = buildPairingAttemptUrls({
      ...base,
      host: 'danis-macbook.local',
      tailscale_host: 'desk.tail1234.ts.net',
      ips: ['192.168.1.42', '100.64.0.7'],
    })
    expect(urls).toEqual([
      'wss://desk.tail1234.ts.net:47823/stream',
      'wss://danis-macbook.local:47823/stream',
      'wss://192.168.1.42:47823/stream',
      'wss://100.64.0.7:47823/stream',
    ])
  })
})

describe('parsePairingQr with a Tailscale name', () => {
  const qr = {
    v: 1,
    ips: ['192.168.1.42'],
    port: 47823,
    fingerprint: 'AB',
    pairing_token: 'p',
    device_hint: 'D',
  }

  it('accepts a string tailscale_host', () => {
    const parsed = parsePairingQr(
      JSON.stringify({ ...qr, tailscale_host: 'desk.tail1234.ts.net' }),
    )
    expect(parsed?.tailscale_host).toBe('desk.tail1234.ts.net')
  })

  it('rejects a tailscale_host that is not a string', () => {
    expect(
      parsePairingQr(JSON.stringify({ ...qr, tailscale_host: 7 })),
    ).toBeNull()
  })
})

describe('parsePairingCompleteFrame', () => {
  it('extracts device_token + device_id from a valid frame', () => {
    const raw = JSON.stringify({
      op: 'pairing_complete',
      body: {
        op_id: 1,
        body: { device_token: 'tok', device_id: 'id' },
      },
    })
    expect(parsePairingCompleteFrame(raw)).toEqual({
      device_token: 'tok',
      device_id: 'id',
    })
  })

  it('returns null on the wrong op', () => {
    const raw = JSON.stringify({
      op: 'auth_ok',
      body: { body: { device_token: 'tok', device_id: 'id' } },
    })
    expect(parsePairingCompleteFrame(raw)).toBeNull()
  })

  it('returns null when a required field is missing', () => {
    const raw = JSON.stringify({
      op: 'pairing_complete',
      body: { op_id: 1, body: { device_token: 'tok' } },
    })
    expect(parsePairingCompleteFrame(raw)).toBeNull()
  })

  it('returns null on unparseable JSON', () => {
    expect(parsePairingCompleteFrame('not-json')).toBeNull()
    expect(parsePairingCompleteFrame('')).toBeNull()
  })
})

describe('formatFingerprintForVisualCompare', () => {
  it('groups a full 32-pair SHA-256 into 4-pair blocks', () => {
    const fp = Array.from({ length: 32 }, (_, i) =>
      i.toString(16).padStart(2, '0').toUpperCase(),
    ).join(':')
    const formatted = formatFingerprintForVisualCompare(fp)
    // 8 blocks × 4 pairs = 32 pairs total; joined by double space.
    const blocks = formatted.split('  ')
    expect(blocks).toHaveLength(8)
    // Every block is exactly 4 pairs (11 chars: 4 hex-pairs + 3 colons).
    for (const b of blocks) {
      expect(b.split(':')).toHaveLength(4)
    }
  })

  it('handles a shorter fingerprint gracefully', () => {
    const fp = 'AB:CD:EF:12:34:56'
    expect(formatFingerprintForVisualCompare(fp)).toBe('AB:CD:EF:12  34:56')
  })

  it('returns an empty string for an empty input', () => {
    expect(formatFingerprintForVisualCompare('')).toBe('')
  })
})

describe('shouldOfferPush', () => {
  it('offers once, right after pairing, when nothing is settled yet', () => {
    expect(shouldOfferPush({ support: 'ok', permission: 'undetermined' })).toBe(
      true,
    )
  })

  it('does not re-ask once the user has answered', () => {
    expect(shouldOfferPush({ support: 'ok', permission: 'granted' })).toBe(
      false,
    )
    expect(shouldOfferPush({ support: 'ok', permission: 'denied' })).toBe(false)
  })

  it('does not offer on a device that cannot receive push', () => {
    expect(
      shouldOfferPush({ support: 'unsupported', permission: 'undetermined' }),
    ).toBe(false)
  })
})

describe('pairingUrlHost', () => {
  it('returns the host of a pairing attempt URL', () => {
    expect(pairingUrlHost('wss://192.168.1.42:47823/stream')).toBe(
      '192.168.1.42',
    )
    expect(pairingUrlHost('wss://mac.tail1234.ts.net:28617/stream')).toBe(
      'mac.tail1234.ts.net',
    )
  })

  it('returns null for any other shape', () => {
    expect(pairingUrlHost('https://example.com/')).toBeNull()
  })
})

describe('pairingRefusal', () => {
  it('reads the code the desktop puts in its auth_fail reason', () => {
    expect(pairingRefusal('pairing_declined: the request was declined')).toBe(
      'declined',
    )
    expect(pairingRefusal('pairing_timeout: not approved in time')).toBe(
      'timeout',
    )
    expect(pairingRefusal('pairing_canceled: window closed')).toBe('canceled')
    expect(
      pairingRefusal('pairing_contested: another device used the same code'),
    ).toBe('contested')
  })

  it('is null for failures that are worth another endpoint', () => {
    expect(pairingRefusal('pairing timeout at wss://x:1/stream')).toBeNull()
    expect(
      pairingRefusal('socket closed before pairing_complete: 1006'),
    ).toBeNull()
    expect(pairingRefusal('pairing_start timeout: not received')).toBeNull()
  })
})

describe('parsePairingCodeFrame', () => {
  it('reads the code the desktop sends while it asks its user', () => {
    expect(
      parsePairingCodeFrame(
        JSON.stringify({ op: 'pairing_code', body: { code: '482 913' } }),
      ),
    ).toBe('482 913')
  })

  it('is null for other frames and malformed input', () => {
    expect(
      parsePairingCodeFrame(JSON.stringify({ op: 'auth_ok', body: {} })),
    ).toBeNull()
    expect(
      parsePairingCodeFrame(JSON.stringify({ op: 'pairing_code', body: {} })),
    ).toBeNull()
    expect(parsePairingCodeFrame('not json')).toBeNull()
  })
})
