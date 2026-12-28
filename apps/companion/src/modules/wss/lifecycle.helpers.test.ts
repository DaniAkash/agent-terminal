import { describe, expect, test } from 'bun:test'
import {
  classifyAppStateTransition,
  classifyNetInfoChange,
  decideForegroundAction,
  decideForegroundReattach,
  executeForegroundAction,
  executeNetInfoAction,
  type NetContext,
  netContextFromNetInfo,
  shouldClaimOnFocus,
  TRUSTED_BACKGROUND_MS,
  toAppStateStatus,
} from './lifecycle.helpers'

describe('classifyAppStateTransition', () => {
  test('active -> background is a background transition', () => {
    expect(classifyAppStateTransition('active', 'background')).toBe(
      'background',
    )
  })

  test('active -> inactive counts as background too (iOS quick-swipe path)', () => {
    expect(classifyAppStateTransition('active', 'inactive')).toBe('background')
  })

  test('background -> active is a foreground transition', () => {
    expect(classifyAppStateTransition('background', 'active')).toBe(
      'foreground',
    )
  })

  test('inactive -> active is a foreground transition', () => {
    expect(classifyAppStateTransition('inactive', 'active')).toBe('foreground')
  })

  test('active -> active is a no-op', () => {
    expect(classifyAppStateTransition('active', 'active')).toBe('none')
  })

  test('background -> inactive is a no-op (neither edge we care about)', () => {
    expect(classifyAppStateTransition('background', 'inactive')).toBe('none')
  })

  test('inactive -> background is a no-op', () => {
    expect(classifyAppStateTransition('inactive', 'background')).toBe('none')
  })
})

describe('decideForegroundAction', () => {
  test('no paired device: skip', () => {
    expect(decideForegroundAction(0, 'connected', false)).toBe('skip')
    expect(decideForegroundAction(9_999_999, 'unreachable', false)).toBe('skip')
  })

  test('already connecting: skip so we do not double the ladder', () => {
    expect(decideForegroundAction(0, 'connecting', true)).toBe('skip')
    expect(decideForegroundAction(90_000, 'connecting', true)).toBe('skip')
  })

  test('short background AND currently connected: probe', () => {
    expect(decideForegroundAction(10_000, 'connected', true)).toBe('probe')
    expect(
      decideForegroundAction(TRUSTED_BACKGROUND_MS, 'connected', true),
    ).toBe('probe')
  })

  test('long background (> TRUSTED_BACKGROUND_MS): reconnect', () => {
    expect(
      decideForegroundAction(TRUSTED_BACKGROUND_MS + 1, 'connected', true),
    ).toBe('reconnect')
    expect(decideForegroundAction(300_000, 'connected', true)).toBe('reconnect')
  })

  test('was offline (unreachable / disconnected / auth_failed) with a record: reconnect', () => {
    expect(decideForegroundAction(0, 'unreachable', true)).toBe('reconnect')
    expect(decideForegroundAction(0, 'disconnected', true)).toBe('reconnect')
    expect(decideForegroundAction(0, 'auth_failed', true)).toBe('reconnect')
  })

  test('after the person tapped Disconnect, coming back never reconnects', () => {
    expect(decideForegroundAction(0, 'user_disconnected', true)).toBe('skip')
    expect(
      decideForegroundAction(
        TRUSTED_BACKGROUND_MS + 1,
        'user_disconnected',
        true,
      ),
    ).toBe('skip')
  })
})

describe('netContextFromNetInfo', () => {
  test('wifi carries its address and SSID in the key', () => {
    expect(
      netContextFromNetInfo({
        type: 'wifi',
        isConnected: true,
        isInternetReachable: true,
        details: { ipAddress: '192.168.1.9', ssid: 'home' },
      }),
    ).toEqual({ kind: 'wifi', key: 'wifi:192.168.1.9:home' })
  })

  test('a disconnected phone is none whatever the type says', () => {
    expect(
      netContextFromNetInfo({
        type: 'wifi',
        isConnected: false,
        isInternetReachable: false,
      }).kind,
    ).toBe('none')
  })

  test('cellular, vpn and ethernet map to their routing kinds', () => {
    const kind = (type: string) =>
      netContextFromNetInfo({
        type,
        isConnected: true,
        isInternetReachable: true,
      }).kind
    expect(kind('cellular')).toBe('cellular')
    expect(kind('vpn')).toBe('other')
    expect(kind('ethernet')).toBe('other')
    expect(kind('unknown')).toBe('unknown')
  })
})

describe('classifyNetInfoChange', () => {
  const wifi: NetContext = { kind: 'wifi', key: 'wifi:192.168.1.9:home' }
  const otherWifi: NetContext = { kind: 'wifi', key: 'wifi:10.0.0.4:cafe' }
  const cell: NetContext = { kind: 'cellular', key: 'cellular::' }
  const none: NetContext = { kind: 'none', key: 'none' }

  test('after the person tapped Disconnect, no network change reconnects', () => {
    expect(
      classifyNetInfoChange(wifi, cell, true, 'user_disconnected', true),
    ).toBe('skip')
    expect(
      classifyNetInfoChange(none, wifi, true, 'user_disconnected', true),
    ).toBe('skip')
    expect(
      classifyNetInfoChange(wifi, wifi, true, 'user_disconnected', true),
    ).toBe('skip')
  })

  test('no network at all while connected: force-close', () => {
    expect(classifyNetInfoChange(wifi, none, false, 'connected', true)).toBe(
      'force-close',
    )
  })

  test('a Wi-Fi without internet while connected is not a reason to close', () => {
    expect(classifyNetInfoChange(wifi, wifi, false, 'connected', true)).toBe(
      'skip',
    )
  })

  test('Wi-Fi to cellular while connected: migrate', () => {
    expect(classifyNetInfoChange(wifi, cell, true, 'connected', true)).toBe(
      'migrate',
    )
  })

  test('cellular back to Wi-Fi while connected: migrate', () => {
    expect(classifyNetInfoChange(cell, wifi, true, 'connected', true)).toBe(
      'migrate',
    )
  })

  test('one Wi-Fi to another while connected: migrate', () => {
    expect(
      classifyNetInfoChange(wifi, otherWifi, true, 'connected', true),
    ).toBe('migrate')
  })

  test('a network change while unreachable or stopped: reconnect', () => {
    expect(classifyNetInfoChange(none, wifi, true, 'unreachable', true)).toBe(
      'reconnect',
    )
    expect(classifyNetInfoChange(wifi, cell, null, 'unreachable', true)).toBe(
      'reconnect',
    )
  })

  test('the same network becoming reachable while unreachable: reconnect', () => {
    expect(classifyNetInfoChange(wifi, wifi, true, 'unreachable', true)).toBe(
      'reconnect',
    )
  })

  test('still no network while unreachable: skip', () => {
    expect(classifyNetInfoChange(wifi, none, false, 'unreachable', true)).toBe(
      'skip',
    )
  })

  test('a user who chose Disconnect stays disconnected', () => {
    expect(classifyNetInfoChange(wifi, cell, true, 'disconnected', true)).toBe(
      'skip',
    )
  })

  test('a ladder already running is left to finish', () => {
    expect(classifyNetInfoChange(wifi, cell, true, 'connecting', true)).toBe(
      'skip',
    )
  })

  test('no paired device: skip', () => {
    expect(classifyNetInfoChange(wifi, cell, true, 'connected', false)).toBe(
      'skip',
    )
  })
})

describe('executeForegroundAction', () => {
  type Rec = { id: string }
  const record: Rec = { id: 'r1' }

  function makeDeps(
    overrides: Partial<{
      autoConnect: (r: Rec) => Promise<void>
      probeConnection: () => Promise<'alive' | 'dead'>
      forceClose: (reason: string) => void
      migrate: (r: Rec) => Promise<void>
    }> = {},
  ) {
    const calls: string[] = []
    const deps = {
      autoConnect: async (r: Rec) => {
        calls.push(`autoConnect:${r.id}`)
      },
      probeConnection: async () => 'alive' as const,
      forceClose: (r: string) => {
        calls.push(`forceClose:${r}`)
      },
      migrate: async (r: Rec) => {
        calls.push(`migrate:${r.id}`)
      },
      ...overrides,
    }
    return { deps, calls }
  }

  test('action=skip is a no-op regardless of record', async () => {
    const { deps, calls } = makeDeps()
    await executeForegroundAction('skip', record, deps)
    await executeForegroundAction('skip', null, deps)
    expect(calls).toEqual([])
  })

  test('action=reconnect with a record calls autoConnect once', async () => {
    const { deps, calls } = makeDeps()
    await executeForegroundAction('reconnect', record, deps)
    expect(calls).toEqual(['autoConnect:r1'])
  })

  test('action=reconnect with null record does nothing (guard against races)', async () => {
    const { deps, calls } = makeDeps()
    await executeForegroundAction('reconnect', null, deps)
    expect(calls).toEqual([])
  })

  test('action=probe: alive verdict does NOT reconnect', async () => {
    let probes = 0
    const { deps, calls } = makeDeps({
      probeConnection: async () => {
        probes++
        return 'alive'
      },
    })
    await executeForegroundAction('probe', record, deps)
    expect(probes).toBe(1)
    expect(calls).toEqual([])
  })

  test('action=probe: dead verdict reconnects', async () => {
    const { deps, calls } = makeDeps({
      probeConnection: async () => 'dead',
    })
    await executeForegroundAction('probe', record, deps)
    expect(calls).toEqual(['autoConnect:r1'])
  })

  test('action=probe with null record: skip entirely (no probe either)', async () => {
    let probes = 0
    const { deps, calls } = makeDeps({
      probeConnection: async () => {
        probes++
        return 'dead'
      },
    })
    await executeForegroundAction('probe', null, deps)
    expect(probes).toBe(0)
    expect(calls).toEqual([])
  })

  test('reports what it actually did, not what it set out to do', async () => {
    const { deps } = makeDeps()
    expect(await executeForegroundAction('skip', record, deps)).toBe('skipped')
    expect(await executeForegroundAction('probe', null, deps)).toBe('skipped')
    expect(await executeForegroundAction('reconnect', record, deps)).toBe(
      'reconnected',
    )
    expect(await executeForegroundAction('probe', record, deps)).toBe('alive')

    const dead = makeDeps({ probeConnection: async () => 'dead' })
    expect(await executeForegroundAction('probe', record, dead.deps)).toBe(
      'reconnected',
    )
  })
})

describe('decideForegroundReattach', () => {
  test('a socket that survived the background is re-attached by hand', () => {
    expect(decideForegroundReattach('alive')).toBe('reclaim')
  })

  test('a reconnect re-attaches itself, so asking again is skipped', () => {
    expect(decideForegroundReattach('reconnected')).toBe('skip')
  })

  test('a foreground that did nothing has nothing to re-attach', () => {
    expect(decideForegroundReattach('skipped')).toBe('skip')
  })
})

describe('shouldClaimOnFocus', () => {
  test('a session in view on an active app claims the terminal width', () => {
    expect(shouldClaimOnFocus('active')).toBe(true)
  })

  test('focus firing on the way out of the app claims nothing', () => {
    expect(shouldClaimOnFocus('background')).toBe(false)
    expect(shouldClaimOnFocus('inactive')).toBe(false)
    expect(shouldClaimOnFocus('unknown')).toBe(false)
  })
})

describe('executeNetInfoAction', () => {
  type Rec = { id: string }
  const record: Rec = { id: 'r1' }

  function makeDeps() {
    const calls: string[] = []
    const deps = {
      autoConnect: async (r: Rec) => {
        calls.push(`autoConnect:${r.id}`)
      },
      probeConnection: async () => 'alive' as const,
      forceClose: (reason: string) => {
        calls.push(`forceClose:${reason}`)
      },
      migrate: async (r: Rec) => {
        calls.push(`migrate:${r.id}`)
      },
    }
    return { deps, calls }
  }

  test('action=skip is a no-op', () => {
    const { deps, calls } = makeDeps()
    executeNetInfoAction('skip', record, deps)
    executeNetInfoAction('skip', null, deps)
    expect(calls).toEqual([])
  })

  test('action=force-close calls forceClose with the "network unreachable" reason', () => {
    const { deps, calls } = makeDeps()
    executeNetInfoAction('force-close', record, deps)
    expect(calls).toEqual(['forceClose:network unreachable'])
  })

  test('action=force-close ignores the record (works with or without one)', () => {
    const { deps, calls } = makeDeps()
    executeNetInfoAction('force-close', null, deps)
    expect(calls).toEqual(['forceClose:network unreachable'])
  })

  test('action=reconnect with a record kicks autoConnect', () => {
    const { deps, calls } = makeDeps()
    executeNetInfoAction('reconnect', record, deps)
    expect(calls).toEqual(['autoConnect:r1'])
  })

  test('action=reconnect with null record is a no-op (guard against races)', () => {
    const { deps, calls } = makeDeps()
    executeNetInfoAction('reconnect', null, deps)
    expect(calls).toEqual([])
  })

  test('action=migrate with a record re-chooses the route', () => {
    const { deps, calls } = makeDeps()
    executeNetInfoAction('migrate', record, deps)
    expect(calls).toEqual(['migrate:r1'])
  })
})

describe('toAppStateStatus', () => {
  test.each(['active', 'background', 'inactive', 'extension', 'unknown'])(
    'passes %s through unchanged',
    (value) => {
      expect(toAppStateStatus(value)).toBe(value)
    },
  )

  // React Native 0.88 types currentState as `null | undefined | string`,
  // so all three of these are reachable at runtime rather than theoretical.
  test('absent state reads as unknown rather than throwing', () => {
    expect(toAppStateStatus(null)).toBe('unknown')
    expect(toAppStateStatus(undefined)).toBe('unknown')
  })

  test('an unrecognised state reads as unknown', () => {
    expect(toAppStateStatus('definitely-not-a-state')).toBe('unknown')
  })
})
