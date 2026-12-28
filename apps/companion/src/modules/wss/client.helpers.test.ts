import { describe, expect, test } from 'bun:test'
import {
  computeBackoffDelay,
  FAILED_PASSES_BEFORE_STOP,
  ladderPassResult,
  lanProbeDelay,
  SAME_URL_RETRIES_BEFORE_LADDER,
  shouldProbeForLan,
  shouldStopRetrying,
  shouldWalkLadder,
  stoppedMessage,
} from './client.helpers'

describe('computeBackoffDelay', () => {
  // Zero-jitter random for deterministic assertions on the exponential
  // branch; the fast-attempt branch (attempts 0 and 1) ignores random.
  const zeroRandom = () => 0
  const maxRandom = () => 0.9999

  test('first two attempts fire fast (250 ms, 500 ms) so foreground resume feels instant', () => {
    expect(computeBackoffDelay(0)).toBe(250)
    expect(computeBackoffDelay(1)).toBe(500)
  })

  test('fast attempts ignore the jitter source', () => {
    expect(computeBackoffDelay(0, { random: maxRandom })).toBe(250)
    expect(computeBackoffDelay(1, { random: maxRandom })).toBe(500)
  })

  test('exponential branch doubles each attempt from a 1 s base', () => {
    expect(computeBackoffDelay(2, { random: zeroRandom })).toBe(1_000)
    expect(computeBackoffDelay(3, { random: zeroRandom })).toBe(2_000)
    expect(computeBackoffDelay(4, { random: zeroRandom })).toBe(4_000)
    expect(computeBackoffDelay(5, { random: zeroRandom })).toBe(8_000)
    expect(computeBackoffDelay(6, { random: zeroRandom })).toBe(16_000)
  })

  test('caps at 30 s + jitter', () => {
    // 1000 * 2^(7-2) = 32000, capped to 30000. Plus jitter.
    expect(computeBackoffDelay(7, { random: zeroRandom })).toBe(30_000)
    expect(computeBackoffDelay(10, { random: zeroRandom })).toBe(30_000)
    expect(computeBackoffDelay(100, { random: zeroRandom })).toBe(30_000)
  })

  test('adds 0-249 ms of jitter on the exponential branch', () => {
    // Deterministic random source pinned at 0.5 yields exactly floor(125).
    const midRandom = () => 0.5
    expect(computeBackoffDelay(2, { random: midRandom })).toBe(1_125)
    expect(computeBackoffDelay(3, { random: midRandom })).toBe(2_125)
    // Upper edge: 0.9999 * 250 -> 249.
    expect(computeBackoffDelay(2, { random: maxRandom })).toBe(1_249)
    expect(computeBackoffDelay(7, { random: maxRandom })).toBe(30_249)
  })

  test('jitter is always in [0, 249]', () => {
    // Sample a chunk of the real Math.random source and verify every
    // exponential-branch delay lands in the expected band.
    for (let i = 0; i < 200; i++) {
      const d = computeBackoffDelay(2)
      expect(d).toBeGreaterThanOrEqual(1_000)
      expect(d).toBeLessThanOrEqual(1_249)
    }
  })
})

describe('shouldWalkLadder', () => {
  test('retries the last working URL first', () => {
    for (let attempt = 0; attempt < SAME_URL_RETRIES_BEFORE_LADDER; attempt++) {
      expect(shouldWalkLadder(attempt, true)).toBe(false)
    }
  })

  test('walks every route once the last working URL keeps failing', () => {
    expect(shouldWalkLadder(SAME_URL_RETRIES_BEFORE_LADDER, true)).toBe(true)
    expect(shouldWalkLadder(SAME_URL_RETRIES_BEFORE_LADDER + 5, true)).toBe(
      true,
    )
  })

  test('never walks a ladder without a paired device', () => {
    expect(shouldWalkLadder(10, false)).toBe(false)
  })

  test('walks at once when the last URL cannot work on this network', () => {
    expect(shouldWalkLadder(0, true, false)).toBe(true)
  })
})

describe('shouldStopRetrying', () => {
  test('keeps going until the allowed number of failed passes', () => {
    expect(shouldStopRetrying(FAILED_PASSES_BEFORE_STOP - 1, 4)).toBe(false)
    expect(shouldStopRetrying(FAILED_PASSES_BEFORE_STOP, 4)).toBe(true)
  })

  test('stops at once when there is no route to try', () => {
    expect(shouldStopRetrying(0, 0)).toBe(true)
  })
})

describe('lanProbeDelay', () => {
  test('probes quickly at first, then settles at two minutes', () => {
    expect(lanProbeDelay(0)).toBe(15_000)
    expect(lanProbeDelay(1)).toBe(30_000)
    expect(lanProbeDelay(2)).toBe(60_000)
    expect(lanProbeDelay(3)).toBe(120_000)
    expect(lanProbeDelay(50)).toBe(120_000)
  })
})

describe('shouldProbeForLan', () => {
  test('probes only while on Tailscale and on a network with a local path', () => {
    expect(shouldProbeForLan('tailnet', 'wifi', 2)).toBe(true)
    expect(shouldProbeForLan('tailnet', 'other', 2)).toBe(true)
    expect(shouldProbeForLan('tailnet', 'cellular', 2)).toBe(false)
    expect(shouldProbeForLan('lan', 'wifi', 2)).toBe(false)
    expect(shouldProbeForLan('tailnet', 'wifi', 0)).toBe(false)
  })
})

describe('stoppedMessage', () => {
  test('says what to do, without dashes', () => {
    for (const text of [stoppedMessage(false), stoppedMessage(true)]) {
      expect(text).not.toMatch(/[\u2013\u2014]/)
    }
    expect(stoppedMessage(false)).toContain('Tailscale')
    expect(stoppedMessage(true)).toContain('offline')
  })
})

describe('ladderPassResult', () => {
  test('a hit is a hit', () => {
    expect(ladderPassResult(true, false)).toBe('hit')
  })
  test('a pass cut short by an intentional disconnect does not count as failed', () => {
    expect(ladderPassResult(false, true)).toBe('aborted')
  })
  test('a pass that tried every route and found none is failed', () => {
    expect(ladderPassResult(false, false)).toBe('failed')
  })
})
