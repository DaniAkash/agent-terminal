import { createTabWriteQueue } from '@/modules/mods/tab-write-queue'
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
 * Called once in main.tsx bootstrap, after startModListener().
 */
export function startCwdPersist(): void {
  const lastSeen = new Map<string, string>()
  const queue = createTabWriteQueue<string>(DEBOUNCE_MS, updateTabCwd)

  $tabMeta.subscribe((allMeta) => {
    for (const [tabKey, meta] of Object.entries(allMeta)) {
      if (!meta.cwd) continue
      const cwd = meta.cwd
      if (lastSeen.get(tabKey) === cwd) continue
      lastSeen.set(tabKey, cwd)
      queue(tabKey, cwd)
    }
  })
}
