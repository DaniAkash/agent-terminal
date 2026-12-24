import { atom, computed } from 'nanostores'
import type { WTermHandle } from '@/components/WTermTerminal/wterm-terminal.handle'
import { $activeProjectId, $activeTabId } from '@/modules/stores/$navigation'
import { $projects } from '@/modules/stores/$projects'
import { runtimeKeyFor } from '@/screens/workspace/workspace.helpers'

/** Every mounted pane's handle, keyed by its tab's runtime key. */
export const $terminalHandles = atom<Map<string, WTermHandle>>(new Map())

/**
 * The active tab's runtime key, derived from navigation; null when nothing
 * is selected. `$projects` is an input because a moved tab keeps its key
 * while its place changes.
 */
export const $activeTabKey = computed(
  [$activeProjectId, $activeTabId, $projects],
  (projectId, activeTabsByProject, projects) => {
    const tabId = activeTabsByProject[projectId]
    if (!projectId || !tabId) return null
    return runtimeKeyFor(projects, projectId, tabId)
  },
)

export function registerTerminalHandle(
  tabKey: string,
  handle: WTermHandle,
): void {
  const next = new Map($terminalHandles.get())
  next.set(tabKey, handle)
  $terminalHandles.set(next)
}

export function unregisterTerminalHandle(
  tabKey: string,
  handle: WTermHandle,
): void {
  // Identity guard: a same-key re-register can land before this cleanup
  // runs; without the guard we'd wipe the newer handle.
  const current = $terminalHandles.get().get(tabKey)
  if (current !== handle) return
  const next = new Map($terminalHandles.get())
  next.delete(tabKey)
  $terminalHandles.set(next)
}

export function getActiveTerminalHandle(): WTermHandle | null {
  const key = $activeTabKey.get()
  if (!key) return null
  return $terminalHandles.get().get(key) ?? null
}
