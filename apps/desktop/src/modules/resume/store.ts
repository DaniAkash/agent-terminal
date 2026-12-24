/**
 * The tree mutations resume needs.
 *
 * A sibling of `$projects` rather than part of it: the store is at the size
 * the repo allows a file to be, and these four belong to the feature rather
 * than to the tree. They write through `IPC.saveProjects` like every other
 * mutation, which is the only way a project tree is ever persisted.
 */

import { IPC } from '@/modules/ipc/commands'
import { $projects } from '@/modules/stores/$projects'
import {
  placeOfRuntimeKey,
  type TabPlace,
} from '@/screens/workspace/workspace.helpers'
import type { Project, Tab } from '@/screens/workspace/workspace.types'

/** The tree with one change to the tab whose terminal runs under `tabKey`. */
function withTab(tabKey: string, change: (tab: Tab) => Tab): Project[] | null {
  const place = placeOfRuntimeKey($projects.get(), tabKey)
  return place ? withPlace(place, change) : null
}

function withPlace(
  { projectId, tabId }: TabPlace,
  change: (tab: Tab) => Tab,
): Project[] {
  return $projects
    .get()
    .map((p) =>
      p.id !== projectId
        ? p
        : { ...p, tabs: p.tabs.map((t) => (t.id !== tabId ? t : change(t))) },
    )
}

/**
 * Write down that this tab's record is about to be tried, and wait until it
 * is on disk.
 *
 * The wait is the feature. A marker written after the attempt says nothing
 * about an attempt that took the app down with it, and a program that crashes
 * on restore would then crash on every launch for as long as the record
 * lives. Written first, the worst case is one tab that does not come back.
 *
 * Rejects when the write does, so a caller can tell a marker that is on disk
 * from one that only reached memory.
 */
export async function markResumeAttempt(
  tabKey: string,
  recordedAt: number,
): Promise<void> {
  const updated = withTab(tabKey, (t) => ({ ...t, resumeAttempt: recordedAt }))
  if (!updated) return
  $projects.set(updated)
  await IPC.saveProjects(updated)
}

/**
 * Forget that a record was tried, for a record that was refused.
 *
 * A refusal starts nothing, so there is nothing it could have crashed and no
 * reason to spend the tab's one attempt on it. Leaving the marker down would
 * also lose the stated reason, which is only shown on the path that opens the
 * tab.
 */
export function clearResumeAttempt(tabKey: string): void {
  const updated = withTab(tabKey, (t) => ({ ...t, resumeAttempt: undefined }))
  if (updated) persist(updated)
}

/** Whether this project's tabs may come back as what they were running. */
export function setProjectResumeEnabled(
  projectId: string,
  enabled: boolean,
): void {
  persist(
    $projects
      .get()
      .map((p) => (p.id !== projectId ? p : { ...p, resumeEnabled: enabled })),
  )
}

/** Whether this tab comes back at launch rather than when it is opened. */
export function setTabResumeEager(
  projectId: string,
  tabId: string,
  eager: boolean,
): void {
  persist(
    withPlace({ projectId, tabId }, (t) => ({ ...t, resumeEager: eager })),
  )
}

function persist(projects: Project[]): void {
  $projects.set(projects)
  // Disk only, like every other mutation: the WSS push is driven by
  // `initProjectsSync` watching the store.
  IPC.saveProjects(projects).catch(() => {})
}
