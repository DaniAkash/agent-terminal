import { describe, expect, test } from 'bun:test'
import {
  capturedLabel,
  gaugeText,
  mostConstrained,
  primaryReading,
  quotaRings,
  readingText,
  resetLabel,
  usageLine,
} from './helpers'
import type { ProviderUsage, UsageSnapshot, UsageWindow } from './types'

const provider = (id: string, used: number): ProviderUsage => ({
  id,
  name: id,
  status: 'available',
  detected: true,
  windows: [
    { id: 'session', label: 'Session', usedPercent: used, resetsAt: null },
  ],
  source: 'Synthetic source',
  updatedAt: 1000,
  attemptedAt: 1000,
  message: null,
})

function snapshot(providers: ProviderUsage[]): UsageSnapshot {
  return {
    revision: 1,
    preferences: {
      enabled: true,
      refreshSeconds: 300,
      providers: providers.map((p) => p.id),
    },
    providers,
    refreshing: false,
    claudeKeychainSupported: false,
    settingsError: null,
  }
}

describe('Usage limits summaries', () => {
  test('maps weekly and hourly layers for Codex, Claude and OpenCode', () => {
    for (const [id, hourly, weekly] of [
      ['codex', 'session', 'weekly'],
      ['claude-code', 'five_hour', 'seven_day'],
      ['opencode', 'rolling', 'weekly'],
    ]) {
      const data = provider(id, 0)
      data.windows = [
        { id: hourly, label: '5 hours', usedPercent: 0, resetsAt: null },
        { id: weekly, label: 'Weekly', usedPercent: 42, resetsAt: null },
        { id: 'monthly', label: 'Monthly', usedPercent: 99, resetsAt: null },
      ]
      expect(quotaRings(data).hourly?.usedPercent).toBe(0)
      expect(quotaRings(data).weekly?.usedPercent).toBe(42)
    }
  })

  test('keeps missing rings unknown and does not map monthly limits to hourly', () => {
    const data = provider('codex', 20)
    data.windows[0].label = 'Monthly'
    expect(quotaRings(data).hourly).toBeUndefined()
    expect(quotaRings(data).weekly).toBeUndefined()
    data.windows = []
    expect(quotaRings(data)).toEqual({ weekly: undefined, hourly: undefined })
  })

  test('prefers account windows over model-specific weekly windows', () => {
    const data = provider('claude-code', 0)
    data.windows = [
      {
        id: 'seven_day_sonnet',
        label: 'Sonnet · Weekly',
        usedPercent: 99,
        resetsAt: null,
      },
      { id: 'seven_day', label: 'Weekly', usedPercent: 30, resetsAt: null },
    ]
    expect(quotaRings(data).weekly?.usedPercent).toBe(30)
  })
  test('selects the most constrained live window across providers', () => {
    const data = snapshot([provider('codex', 10), provider('claude-code', 89)])
    expect(mostConstrained(data, 1000)?.provider.id).toBe('claude-code')
  })

  test('excludes stale, expired, and unavailable readings', () => {
    const stale = { ...provider('codex', 95), status: 'stale' as const }
    const expired = provider('claude-code', 99)
    expired.windows = [
      { id: 'session', label: 'Session', usedPercent: 99, resetsAt: 999 },
    ]
    expect(mostConstrained(snapshot([stale, expired]), 1000)).toBeNull()
    expect(mostConstrained(null)).toBeNull()
    const paused = snapshot([provider('codex', 50)])
    paused.preferences.enabled = false
    expect(mostConstrained(paused)).toBeNull()
  })

  test('zero reported usage remains a real reading', () => {
    expect(
      mostConstrained(snapshot([provider('codex', 0)]), 1000)?.window
        .usedPercent,
    ).toBe(0)
    expect(mostConstrained(snapshot([]), 1000)).toBeNull()
  })

  test('distinguishes unknown resets from resets that have passed', () => {
    expect(resetLabel(null, 1000)).toBe('Reset not reported')
    expect(resetLabel(900, 1000)).toBe('Reset time passed. Refresh to update.')
    expect(resetLabel(1001, 1000)).toBe('Resets in 1m')
    expect(resetLabel(8260, 1000)).toBe('Resets in 2h 1m')
    expect(resetLabel(91400, 1000)).toBe('Resets in 1d 1h')
  })

  test('shows the capture age without replacing it with a retry time', () => {
    expect(capturedLabel(null, 1000)).toBe('Not refreshed yet')
    expect(capturedLabel(950, 1000)).toBe('Captured just now')
    expect(capturedLabel(100, 1000)).toBe('Captured 15m ago')
  })
})

describe('usageLine', () => {
  test("reads the tightest window of the row's own agent", () => {
    const snap = snapshot([provider('claude-code', 62), provider('codex', 10)])
    expect(usageLine(snap, 'claude-code', 500)).toEqual({
      percentLeft: 38,
      label: 'claude-code usage · 38% left this session',
    })
  })

  test('falls back to the provider status when there is no current window', () => {
    const snap = snapshot([
      { ...provider('codex', 0), status: 'not_configured' },
    ])
    expect(usageLine(snap, 'codex', 500)).toEqual({
      label: 'codex usage · Needs sign-in',
    })
  })

  test('is hidden when usage limits are off or the provider is not turned on', () => {
    const snap = snapshot([provider('claude-code', 50)])
    expect(
      usageLine(
        { ...snap, preferences: { ...snap.preferences, enabled: false } },
        'claude-code',
      ),
    ).toBeNull()
    expect(usageLine(snap, 'codex')).toBeNull()
  })
})

const win = (id: string, label: string, used: number): UsageWindow => ({
  id,
  label,
  usedPercent: used,
  resetsAt: null,
})

function claude(windows: UsageWindow[]): UsageSnapshot {
  const data = provider('claude-code', 0)
  data.name = 'Claude Code'
  data.windows = windows
  return snapshot([data])
}

describe('the window usage labels lead with', () => {
  test('reads the 5-hour session window when it is reported', () => {
    const snap = claude([
      win('five_hour', '5 hours', 40),
      win('seven_day', 'Weekly', 90),
    ])
    expect(usageLine(snap, 'claude-code', 500)?.label).toBe(
      'Claude Code usage · 60% left this session',
    )
  })

  test('falls back to the weekly window when no session window is reported', () => {
    const snap = claude([win('seven_day', 'Weekly', 11)])
    expect(usageLine(snap, 'claude-code', 500)).toEqual({
      percentLeft: 89,
      label: 'Claude Code usage · 89% left this week',
    })
  })

  test('treats a weekly-length window keyed as a session as weekly', () => {
    const codex = provider('codex', 0)
    codex.windows = [win('session', 'Weekly', 0)]
    const reading = primaryReading(snapshot([codex]), 500, 'codex')
    expect(reading && readingText(reading.window)).toBe('100% left this week')
  })

  test('then falls back to the next window from the shortest period to the longest', () => {
    const snap = claude([
      win('monthly', 'Monthly', 5),
      win('seven_day_sonnet', 'Sonnet · Weekly', 50),
    ])
    expect(usageLine(snap, 'claude-code', 500)?.label).toBe(
      'Claude Code usage · 50% left this week for Sonnet',
    )
  })

  test('prefers the account session window over a model session window', () => {
    const codex = provider('codex', 0)
    codex.windows = [
      win('model-0-session', 'Spark · 5 hours', 95),
      win('session', '5 hours', 10),
    ]
    expect(primaryReading(snapshot([codex]), 500)?.window.id).toBe('session')
  })

  test('says no limits were reported instead of a bare status', () => {
    expect(usageLine(claude([]), 'claude-code', 500)?.label).toBe(
      'Claude Code usage · No limits reported',
    )
  })

  test('says the numbers are out of date when the reading is stale', () => {
    const stale = claude([win('seven_day', 'Weekly', 11)])
    stale.providers[0].status = 'stale'
    expect(usageLine(stale, 'claude-code', 500)?.label).toBe(
      'Claude Code usage · Out of date',
    )
    const expired = claude([
      { ...win('seven_day', 'Weekly', 11), resetsAt: 400 },
    ])
    expect(usageLine(expired, 'claude-code', 500)?.label).toBe(
      'Claude Code usage · Out of date',
    )
  })

  test('shows nothing when usage limits are off and asks for sign-in when needed', () => {
    const off = claude([win('seven_day', 'Weekly', 11)])
    off.preferences.enabled = false
    expect(usageLine(off, 'claude-code', 500)).toBeNull()
    expect(primaryReading(off, 500)).toBeNull()
    const signedOut = claude([])
    signedOut.providers[0].status = 'not_configured'
    expect(usageLine(signedOut, 'claude-code', 500)?.label).toBe(
      'Claude Code usage · Needs sign-in',
    )
  })
})

describe('gauge words follow the same reading order', () => {
  const gauge = (windows: UsageWindow[]) => {
    const data = provider('claude-code', 0)
    data.name = 'Claude Code'
    data.windows = windows
    return gaugeText(data, 500)
  }

  test('leads with the session window and shows the week beside it', () => {
    expect(
      gauge([win('five_hour', '5 hours', 38), win('seven_day', 'Weekly', 11)]),
    ).toMatchObject({ centre: '62%', caption: 'Week 89% left' })
  })

  test('leads with the weekly window when no session window is reported', () => {
    expect(gauge([win('seven_day', 'Weekly', 11)])).toEqual({
      centre: '89%',
      caption: 'This week',
      label: 'Claude Code. 89% left this week.',
    })
  })

  test('then leads with the next shortest window', () => {
    expect(gauge([win('monthly', 'Monthly', 20)])).toMatchObject({
      centre: '80%',
      caption: 'This month',
    })
  })

  test('explains an empty gauge instead of showing a placeholder', () => {
    expect(gauge([])).toMatchObject({
      centre: '',
      caption: 'No limits reported',
    })
    const signedOut = provider('claude-code', 0)
    signedOut.status = 'not_configured'
    expect(gaugeText(signedOut, 500)).toMatchObject({
      centre: '',
      caption: 'Needs sign-in',
    })
  })
})
