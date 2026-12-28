import { describe, expect, test } from 'bun:test'
import { homeKind, revokedCopy } from './home.helpers'

const paired = { revoked: false, hasRecord: true }

describe('homeKind', () => {
  test('no paired desktop is the first-run screen whatever the socket says', () => {
    expect(
      homeKind({ revoked: false, hasRecord: false, status: 'connected' }),
    ).toBe('unpaired')
    expect(
      homeKind({
        revoked: false,
        hasRecord: false,
        status: 'user_disconnected',
      }),
    ).toBe('unpaired')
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

  test('a revoked phone says so, even once another desktop has taken over', () => {
    expect(
      homeKind({ revoked: true, hasRecord: false, status: 'disconnected' }),
    ).toBe('revoked')
    expect(
      homeKind({ revoked: true, hasRecord: true, status: 'connected' }),
    ).toBe('revoked')
  })

  test('connected is connected', () => {
    expect(homeKind({ ...paired, status: 'connected' })).toBe('connected')
  })
})

describe('revokedCopy', () => {
  test('uses the word the desktop uses', () => {
    const copy = revokedCopy('Studio', null)
    expect(copy.title).toBe('Access revoked on the desktop')
    expect(copy.body).toContain('Studio revoked')
  })

  test('offers the desktop that took over, when there is one', () => {
    expect(revokedCopy('Studio', 'Laptop').dismiss).toBe('Continue with Laptop')
    expect(revokedCopy('Studio', null).dismiss).toBe('Dismiss')
  })
})
