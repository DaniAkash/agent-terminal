// Every queue's flush, so a restart can write pending tab values first.
const flushers = new Set<() => void>()

export function flushTabWrites(): void {
  for (const flush of flushers) flush()
}

/**
 * Per-tab debounced write-back into `$projects`.
 *
 * Each persisted value rewrites the whole projects tree to disk, so a value
 * that changes as often as a cwd is queued rather than written straight
 * through. One timer per tab: a tab that is busy cannot starve a quiet one.
 *
 * A pending write is also flushed when the window goes away (blur, hidden,
 * page unload). Those are the deterministic cases, and a flush writes a value
 * that was already queued, so it costs no extra write. A `kill -9` fires none
 * of them, which is why the debounce is short rather than merely flushed: it
 * is the only thing bounding what a crash can lose.
 */
export function createTabWriteQueue<T>(
  debounceMs: number,
  write: (tabKey: string, value: T) => void,
): (tabKey: string, value: T) => void {
  const timers = new Map<string, ReturnType<typeof setTimeout>>()
  const pending = new Map<string, T>()

  const flush = (tabKey: string) => {
    const value = pending.get(tabKey)
    pending.delete(tabKey)
    const timer = timers.get(tabKey)
    if (timer) clearTimeout(timer)
    timers.delete(tabKey)
    if (value !== undefined) write(tabKey, value)
  }

  const flushAll = () => {
    for (const tabKey of [...pending.keys()]) flush(tabKey)
  }

  flushers.add(flushAll)
  window.addEventListener('blur', flushAll)
  window.addEventListener('pagehide', flushAll)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushAll()
  })

  return (tabKey: string, value: T) => {
    pending.set(tabKey, value)
    const prev = timers.get(tabKey)
    if (prev) clearTimeout(prev)
    timers.set(
      tabKey,
      setTimeout(() => flush(tabKey), debounceMs),
    )
  }
}
