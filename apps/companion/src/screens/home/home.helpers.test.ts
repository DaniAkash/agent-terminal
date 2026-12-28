import { describe, expect, test } from 'bun:test'
import { homeKind } from './home.helpers'

const paired = { hasRecord: true }

describe('homeKind', () => {
  test('no paired desktop is the first-run screen whatever the socket says', () => {
    expect(homeKind({ hasRecord: false, status: 'connected' })).toBe('unpaired')
    expect(homeKind({ hasRecord: false, status: 'user_disconnected' })).toBe(
      'unpaired',
    )
  })

  test('a Disconnect the person chose reads as Disconnected, not Connecting', () => {
    expect(homeKind({ ...paired, status: 'user_disconnected' })).toBe(
      'disconnected',
    )
  })

  test('the idle status before the first ladder pass is still Connecting', () => {
    expect(homeKind({ ...paired, status: 'disconnected' })).toBe('connecting')
    expect(homeKind({ ...paired, status: 'connecting' })).toBe('connecting')
  })

  test('a ladder that gave up, or a refused token, is Unreachable', () => {
    expect(homeKind({ ...paired, status: 'unreachable' })).toBe('unreachable')
    expect(homeKind({ ...paired, status: 'auth_failed' })).toBe('unreachable')
  })

  test('connected is connected', () => {
    expect(homeKind({ ...paired, status: 'connected' })).toBe('connected')
  })
})
