/**
 * Whether tabs come back as the programs they were running.
 *
 * Stored in localStorage, per installation, like the notification toggle.
 * Defaults to on: a tab that comes back is the point of the feature, and the
 * flag policy, the trust checks and the per-project switch are what keep it
 * from being a surprise.
 *
 * Off means nothing is restored anywhere, including a tab marked to come back
 * at launch. A kept `--dangerously-skip-permissions` comes back with the
 * agent, so this is the one switch that turns that off too.
 */

const ENABLED_KEY = 'agent-terminal:resume:enabled'

export function resumeEnabled(): boolean {
  if (typeof window === 'undefined') return true
  return window.localStorage.getItem(ENABLED_KEY) !== 'false'
}

export function setResumeEnabled(value: boolean): void {
  if (typeof window === 'undefined') return
  window.localStorage.setItem(ENABLED_KEY, value ? 'true' : 'false')
}
