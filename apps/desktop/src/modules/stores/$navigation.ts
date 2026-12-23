import { invoke } from '@tauri-apps/api/core'
import { atom } from 'nanostores'
import {
  $projects,
  addProject,
  addTab,
  moveTab,
} from '@/modules/stores/$projects'
import { $tabMeta, updateTabMeta } from '@/modules/stores/$tabMeta'
import { renameTabRecency } from '@/modules/stores/$tabRecency'
import {
  type MovedTab,
  neighbourAfterLeaving,
} from '@/modules/tab-move/tab-move.helpers'
import {
  makeTabKey,
  runtimeKeyFor,
  runtimeKeyOf,
} from '@/screens/workspace/workspace.helpers'
import type { Project, Tab } from '@/screens/workspace/workspace.types'

/**
 * Best-effort: clear any pending OS notification for the navigated tab.
 * Navigating counts as acknowledgement. Failures are swallowed (the user
 * is doing something else important — notification cleanup is a side
 * effect, never the focus).
 *
 * Takes a project_id + tab_id pair (NOT a composite) and turns them into
 * the composite the backend keys notifications by.
 */
function dismissNotification(projectId: string, tabId: string): void {
  const composite = runtimeKeyFor($projects.get(), projectId, tabId)
  invoke('notif_cancel', { tabId: composite }).catch(() => {
    /* ignored */
  })
}

// The currently active project ID.
export const $activeProjectId = atom<string>('')

// Per-project active tab. Maps projectId → tabId.
// Populated lazily: when a project becomes active, its first tab is selected
// if no tabId is recorded for it yet.
export const $activeTabId = atom<Record<string, string>>({})

/** Switch to a project. Selects the first tab if none is remembered for it. */
export function navigateToProject(projectId: string): void {
  $activeProjectId.set(projectId)
  const existing = $activeTabId.get()[projectId]
  if (!existing) {
    const project = $projects.get().find((p) => p.id === projectId)
    const firstTabId = project?.tabs[0]?.id
    if (firstTabId) {
      $activeTabId.set({ ...$activeTabId.get(), [projectId]: firstTabId })
    }
  }
}

/** Switch to a specific tab, also updating the active project. */
export function navigateToTab(projectId: string, tabId: string): void {
  $activeProjectId.set(projectId)
  $activeTabId.set({ ...$activeTabId.get(), [projectId]: tabId })
  dismissNotification(projectId, tabId)
  acknowledgeDone(projectId, tabId)
}

/**
 * Seeing a finished tab is acknowledging it, so the green dot goes out
 * everywhere at once rather than lingering for its remaining seconds in
 * the sidebar, the title strip and the palette.
 *
 * This sits beside `dismissNotification` because it is the same idea
 * applied to a different surface, and in the handler rather than in a
 * render effect because the navigation is what caused it. The icon used
 * to do this from a `useEffect` in every copy of itself, which meant one
 * store write per rendered instance of the same tab.
 */
function acknowledgeDone(projectId: string, tabId: string): void {
  const key = runtimeKeyFor($projects.get(), projectId, tabId)
  if ($tabMeta.get()[key]?.doneAt === undefined) return
  updateTabMeta(key, { doneAt: undefined })
}

/**
 * Called BEFORE the tab is removed from $projects.
 * If the removed tab is currently active for its project, selects the nearest
 * remaining tab (previous if possible, otherwise first remaining, otherwise '').
 */
export function onTabRemoved(projectId: string, removedTabId: string): void {
  // Closing a tab also dismisses any pending notification for it.
  dismissNotification(projectId, removedTabId)
  const project = $projects.get().find((p) => p.id === projectId)
  if (!project) return
  const current = $activeTabId.get()[projectId]
  if (current !== removedTabId) return
  const idx = project.tabs.findIndex((t) => t.id === removedTabId)
  const remaining = project.tabs.filter((t) => t.id !== removedTabId)
  const newActive =
    remaining[Math.max(0, idx - 1)]?.id ?? remaining[0]?.id ?? ''
  $activeTabId.set({ ...$activeTabId.get(), [projectId]: newActive })
}

/**
 * Open a fresh tab in `projectId`, inheriting cwd from a sensible source
 * tab in the same project, and switch to the new tab. Cwd is resolved as:
 *
 *   1. Live OSC 7 cwd from `$tabMeta` (this session's `cd`s)
 *   2. Persisted `Tab.lastCwd` (debounced into `$projects` last session)
 *   3. Otherwise `undefined` → caller falls through to `project.path`
 *
 * Source tab is `$activeTabId` for the project if set, otherwise
 * `project.tabs[0]` — covers the case where the user clicks a non-active
 * project's "+" button, in which case `$activeTabId` has no entry for
 * that project yet (it's lazy-populated on `navigateToProject`, and not
 * persisted across sessions).
 *
 * Why two cwd layers: `$tabMeta` only has entries for tabs whose PTYs
 * have spawned this session. For a project never visited in this session
 * but with persisted state from disk, `$tabMeta` is empty and we need to
 * fall back to the persisted `Tab.lastCwd`. `Tab.lastCwd` itself lags
 * live cwd by up to 2s (cwd-persist.ts debounce), which is why we prefer
 * `$tabMeta` first when both are available.
 */
export function openNewTabInProject(projectId: string): Tab | null {
  const project = $projects.get().find((p) => p.id === projectId)
  if (!project) return null
  // `?? project.tabs[0]` covers BOTH "no entry recorded" AND "recorded id no
  // longer exists in project.tabs" (stale state from a removal that didn't
  // route through onTabRemoved, persistence drift, etc.) — find() returning
  // undefined is treated identically to no entry.
  const activeTabId = $activeTabId.get()[projectId]
  const sourceTab =
    (activeTabId && project.tabs.find((t) => t.id === activeTabId)) ??
    project.tabs[0]
  const inheritCwd = sourceTab
    ? ($tabMeta.get()[runtimeKeyOf(projectId, sourceTab)]?.cwd ??
      sourceTab.lastCwd)
    : undefined
  const newTab = addTab(projectId, inheritCwd || undefined)
  if (!newTab) return null
  navigateToProject(projectId)
  navigateToTab(projectId, newTab.id)
  return newTab
}

/** Initialize navigation from loaded projects (called on app start). */
export function initNavigation(): void {
  const projects = $projects.get()
  const first = projects[0]
  if (first) {
    const firstTabId = first.tabs[0]?.id ?? ''
    $activeProjectId.set(first.id)
    $activeTabId.set({ [first.id]: firstTabId })
  }
}

/**
 * Adds a project with one shell tab and opens it. The shell starts where the
 * active tab is, so a project made from a terminal lands in the same folder.
 */
export function openNewProject(): Project {
  const projectId = $activeProjectId.get()
  const tabId = $activeTabId.get()[projectId]
  const cwd = tabId
    ? ($tabMeta.get()[runtimeKeyFor($projects.get(), projectId, tabId)]?.cwd ??
      '')
    : ''
  const project = addProject(cwd || undefined)
  navigateToProject(project.id)
  navigateToTab(project.id, 'shell')
  return project
}

/**
 * Move a tab to another project and keep everything that points at it
 * pointing at it: the source project's remembered tab, the selection when
 * the moved tab is the active one, and its recency.
 *
 * The active tab stays active, now in its new project, which opens so its
 * row shows. The source project falls back to the tab it would show had the
 * moved tab been closed.
 */
export function moveTabToProject(
  fromProjectId: string,
  tabId: string,
  toProjectId: string,
  toIndex?: number,
): MovedTab | null {
  const source = $projects.get().find((p) => p.id === fromProjectId)
  if (!source) return null
  const remembered = $activeTabId.get()[fromProjectId] === tabId
  const wasActive = remembered && $activeProjectId.get() === fromProjectId
  const fallback = neighbourAfterLeaving(source, tabId)

  const moved = moveTab({
    fromProjectId,
    tabId,
    toProjectId,
    toIndex,
    reveal: wasActive,
  })
  if (!moved) return null
  renameTabRecency(
    makeTabKey(fromProjectId, tabId),
    makeTabKey(toProjectId, moved.tabId),
  )

  // Ordered so the active key never names another tab on the way: the
  // destination learns its tab, then becomes active, and only then does the
  // source pick its fallback. Anything watching the selection (recency,
  // notification suppression) sees one change, to the moved tab.
  if (wasActive) {
    $activeTabId.set({ ...$activeTabId.get(), [toProjectId]: moved.tabId })
    $activeProjectId.set(toProjectId)
  }
  if (remembered) {
    $activeTabId.set({ ...$activeTabId.get(), [fromProjectId]: fallback })
  }
  return moved
}
