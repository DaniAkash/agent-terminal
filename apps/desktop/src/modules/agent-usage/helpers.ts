import type {
  ProviderUsage,
  UsageSnapshot,
  UsageStatus,
  UsageWindow,
} from './types'

export function installationLabel(detected: boolean | null) {
  return detected === null ? 'Checking…' : detected ? 'Installed' : 'Not found'
}

type WindowPeriod = 'session' | 'daily' | 'weekly' | 'monthly' | 'other'

const PERIOD_RANK: Record<WindowPeriod, number> = {
  session: 0,
  daily: 1,
  weekly: 2,
  monthly: 3,
  other: 4,
}

// The Rust providers normalise labels ("5 hours", "Weekly", "Sonnet · Weekly"),
// and a Codex window keyed `session` can be a weekly window, so the label
// decides the period before the id does.
function windowPeriod(window: UsageWindow): WindowPeriod {
  const label = window.label.toLowerCase()
  if (/\bmonth/.test(label)) return 'monthly'
  if (/\bweek/.test(label)) return 'weekly'
  if (/\bdaily\b|\bday\b/.test(label)) return 'daily'
  if (/hours?|session|rolling/.test(label)) return 'session'
  if (['five_hour', 'session', 'rolling'].includes(window.id)) return 'session'
  if (['seven_day', 'weekly'].includes(window.id)) return 'weekly'
  if (window.id === 'monthly') return 'monthly'
  return 'other'
}

/** The model name of a model-specific window ("Sonnet · Weekly"), else null. */
function windowModel(window: UsageWindow): string | null {
  const separator = window.label.indexOf(' · ')
  if (separator > 0) return window.label.slice(0, separator)
  return window.id.startsWith('model-') || /^seven_day_./.test(window.id)
    ? window.label
    : null
}

/**
 * A provider's windows in the order the UI reads them: the 5-hour session
 * window, then the weekly window, then every other window from the shortest
 * period to the longest. Ties go to the tighter window.
 */
export function windowsInReadingOrder(provider: ProviderUsage): UsageWindow[] {
  const rank = (window: UsageWindow) => {
    const period = windowPeriod(window)
    const account = windowModel(window) === null
    if (account && period === 'session') return 0
    if (account && period === 'weekly') return 1
    return 2 + PERIOD_RANK[period]
  }
  return [...provider.windows].sort(
    (a, b) => rank(a) - rank(b) || b.usedPercent - a.usedPercent,
  )
}

/** The account's session and weekly windows, ignoring model-specific ones. */
export function quotaRings(provider: ProviderUsage) {
  const account = (period: WindowPeriod) =>
    provider.windows
      .filter(
        (window) =>
          windowModel(window) === null && windowPeriod(window) === period,
      )
      .sort((a, b) => b.usedPercent - a.usedPercent)[0]
  return { weekly: account('weekly'), hourly: account('session') }
}

const PERIOD_PHRASE: Record<WindowPeriod, string> = {
  session: 'this session',
  daily: 'today',
  weekly: 'this week',
  monthly: 'this month',
  other: '',
}

/** Which stretch of time a window's number covers, in plain words. */
export function windowPhrase(window: UsageWindow): string {
  const period = windowPeriod(window)
  const model = windowModel(window)
  if (period === 'other') return `for ${window.label}`
  return model ? `${PERIOD_PHRASE[period]} for ${model}` : PERIOD_PHRASE[period]
}

/** "89% left this week" for one window. */
export function readingText(window: UsageWindow): string {
  return `${Math.round(100 - window.usedPercent)}% left ${windowPhrase(window)}`
}

export function isCurrent(provider: ProviderUsage, now = Date.now() / 1000) {
  return (
    provider.status === 'available' &&
    !provider.windows.some((window) =>
      window.resetsAt === null ? false : window.resetsAt <= now,
    )
  )
}

export function mostConstrained(
  snapshot: UsageSnapshot | null,
  now = Date.now() / 1000,
) {
  if (!snapshot?.preferences.enabled) return null
  const candidates = snapshot.providers
    .filter(
      (provider) =>
        snapshot.preferences.providers.includes(provider.id) &&
        isCurrent(provider, now),
    )
    .flatMap((provider) =>
      provider.windows.map((window) => ({ provider, window })),
    )
  return candidates.reduce<(typeof candidates)[number] | null>(
    (best, candidate) =>
      !best || candidate.window.usedPercent > best.window.usedPercent
        ? candidate
        : best,
    null,
  )
}

export interface UsageReading {
  provider: ProviderUsage
  window: UsageWindow
}

/**
 * The number the UI leads with. Each provider offers its first window in
 * reading order (session, then weekly, then the shortest other window), and
 * across providers the tightest of those wins. Null when nothing current is
 * reported.
 */
export function primaryReading(
  snapshot: UsageSnapshot | null,
  now = Date.now() / 1000,
  providerId?: string | null,
): UsageReading | null {
  if (!snapshot?.preferences.enabled) return null
  return snapshot.providers
    .filter(
      (provider) =>
        (!providerId || provider.id === providerId) &&
        snapshot.preferences.providers.includes(provider.id) &&
        isCurrent(provider, now),
    )
    .flatMap((provider) => {
      const window = windowsInReadingOrder(provider)[0]
      return window ? [{ provider, window }] : []
    })
    .reduce<UsageReading | null>(
      (best, reading) =>
        !best || reading.window.usedPercent > best.window.usedPercent
          ? reading
          : best,
      null,
    )
}

export function prioritizeProvider(
  providers: ProviderUsage[],
  providerId?: string | null,
) {
  if (!providerId) return providers
  return [...providers].sort(
    (a, b) => Number(b.id === providerId) - Number(a.id === providerId),
  )
}

export function resetLabel(reset: number | null, now = Date.now() / 1000) {
  if (reset === null) return 'Reset not reported'
  const seconds = Math.ceil(reset - now)
  if (seconds <= 0) return 'Reset time passed. Refresh to update.'
  if (seconds >= 86_400)
    return `Resets in ${Math.floor(seconds / 86_400)}d ${Math.floor((seconds % 86_400) / 3600)}h`
  if (seconds >= 3600)
    return `Resets in ${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}m`
  return `Resets in ${Math.ceil(seconds / 60)}m`
}

export function capturedLabel(time: number | null, now = Date.now() / 1000) {
  if (time === null) return 'Not refreshed yet'
  const seconds = Math.max(0, now - time)
  if (seconds < 60) return 'Captured just now'
  if (seconds < 3600) return `Captured ${Math.floor(seconds / 60)}m ago`
  if (seconds < 86_400) return `Captured ${Math.floor(seconds / 3600)}h ago`
  return `Captured ${Math.floor(seconds / 86_400)}d ago`
}

export const STATUS_LABEL: Record<UsageStatus, string> = {
  available: 'Connected',
  disabled: 'Off',
  pending: 'Checking…',
  not_configured: 'Needs sign-in',
  unsupported: 'Not supported',
  stale: 'Last known',
  error: "Couldn't refresh",
}

/**
 * What a usage label says in place of a number: why there is no number,
 * never a bare status such as "Connected".
 */
export function noReadingText(
  provider: ProviderUsage,
  now = Date.now() / 1000,
): string {
  if (provider.status === 'stale') return 'Out of date'
  if (provider.status !== 'available') return STATUS_LABEL[provider.status]
  if (!isCurrent(provider, now)) return 'Out of date'
  return 'No limits reported'
}

export function usageColor(used: number) {
  if (used >= 90) return 'var(--status-error-text)'
  if (used >= 75) return 'var(--status-warning-text)'
  return 'var(--status-running-text)'
}

/** One line about an agent's usage limits, for a surface that has room for it. */
export interface UsageLine {
  /** Percent left in the window the label reads, when one is known. */
  percentLeft?: number
  label: string
}

/**
 * The usage line for one agent's tab, keyed by that agent rather than the
 * active tab, or null when usage limits are off or the user has not turned
 * this provider on. It reads the same window as the status bar's usage
 * button: the session window, else the weekly one, else the next shortest.
 */
export function usageLine(
  snapshot: UsageSnapshot | null,
  providerId: string,
  now = Date.now() / 1000,
): UsageLine | null {
  if (!snapshot?.preferences.enabled) return null
  if (!snapshot.preferences.providers.includes(providerId)) return null
  const provider = snapshot.providers.find((p) => p.id === providerId)
  if (!provider) return null
  const reading = primaryReading(snapshot, now, providerId)
  if (reading) {
    return {
      percentLeft: Math.round(100 - reading.window.usedPercent),
      label: `${provider.name} usage · ${readingText(reading.window)}`,
    }
  }
  return { label: `${provider.name} usage · ${noReadingText(provider, now)}` }
}

const percentLeft = (window: UsageWindow) =>
  `${Math.round(Math.max(0, Math.min(100, 100 - window.usedPercent)))}%`

const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

export interface GaugeText {
  /** The big number: the window usage labels lead with, or empty. */
  centre: string
  /** What the big number covers, or why there is none. */
  caption: string
  /** The whole gauge in words, for the hint and screen readers. */
  label: string
}

/** The words on one provider's gauge, in the same reading order as the labels. */
export function gaugeText(
  provider: ProviderUsage,
  now = Date.now() / 1000,
): GaugeText {
  const readable =
    provider.status === 'available' || provider.status === 'stale'
  if (!readable) {
    const status = STATUS_LABEL[provider.status]
    return {
      centre: '',
      caption: status,
      label: `${provider.name}. ${status}.`,
    }
  }
  const { weekly, hourly } = quotaRings(provider)
  const primary = windowsInReadingOrder(provider)[0]
  const shown = [hourly, weekly, primary].filter(
    (window, index, all): window is UsageWindow =>
      window !== undefined && all.indexOf(window) === index,
  )
  const words = shown.length
    ? shown.map((window) => `${readingText(window)}.`).join(' ')
    : `${noReadingText(provider, now)}.`
  const stale = provider.status === 'stale' || !isCurrent(provider, now)
  const label = `${provider.name}. ${words}${stale && shown.length ? ' Out of date.' : ''}`
  if (!primary) {
    return { centre: '', caption: noReadingText(provider, now), label }
  }
  const caption =
    primary === hourly && weekly
      ? `Week ${percentLeft(weekly)} left`
      : sentence(windowPhrase(primary))
  return { centre: percentLeft(primary), caption, label }
}
