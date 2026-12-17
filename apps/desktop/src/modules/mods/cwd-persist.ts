import { updateTabCwd } from '@/modules/stores/$projects'
import { $tabMeta } from '@/modules/stores/$tabMeta'

const DEBOUNCE_MS = 750

/**
 * Subscribes to $tabMeta and debounces CWD write-backs into $projects.
 *
 * When DirTrackerMod emits a cwd_changed event, $tabMeta is updated immediately.
 * This module waits for the debounce after the last *cwd change* per tab before
 * persisting it to Tab.lastCwd. Updates to other meta fields (git, status, ports)
 * do not reset the timer, preventing those frequent updates from starving the
 * write-back.
 *
 * A pending write is also flushed when the window goes away (blur, hidden, page
 * unload). Those are the deterministic cases: a kill -9 fires none of them, so
 * the debounce itself is the only thing that bounds how much `cd` a crash can
 * lose, which is why it is short rather than merely flushed.
 *
 * Called once in main.tsx bootstrap, after startModListener().
 */
export function startCwdPersist(): void {
  const timers = new Map<string, ReturnType<typeof setTimeout>>()
  const pending = new Map<string, string>()
  const lastSeen = new Map<string, string>()

  const write = (tabKey: string) => {
    const cwd = pending.get(tabKey)
    pending.delete(tabKey)
    const timer = timers.get(tabKey)
    if (timer) clearTimeout(timer)
    timers.delete(tabKey)
    if (cwd !== undefined) updateTabCwd(tabKey, cwd)
  }

  const flushAll = () => {
    for (const tabKey of [...pending.keys()]) write(tabKey)
  }

  $tabMeta.subscribe((allMeta) => {
    for (const [tabKey, meta] of Object.entries(allMeta)) {
      if (!meta.cwd) continue
      const cwd = meta.cwd
      if (lastSeen.get(tabKey) === cwd) continue
      lastSeen.set(tabKey, cwd)
      pending.set(tabKey, cwd)
      const prev = timers.get(tabKey)
      if (prev) clearTimeout(prev)
      timers.set(
        tabKey,
        setTimeout(() => write(tabKey), DEBOUNCE_MS),
      )
    }
  })

  window.addEventListener('blur', flushAll)
  window.addEventListener('pagehide', flushAll)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushAll()
  })
}
