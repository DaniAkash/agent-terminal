import { atom } from 'nanostores'
import { IPC } from '@/modules/ipc/commands'
import { pushClosedTab } from '@/modules/stores/$closedTabs'
import { $tabMeta } from '@/modules/stores/$tabMeta'
import { forgetTabRecency } from '@/modules/stores/$tabRecency'
import {
  freeProjectId,
  freeTabId,
  type MovedTab,
  moveTabInTree,
  type TabMove,
} from '@/modules/tab-move/tab-move.helpers'
import {
  dedupeLabel,
  makeTabKey,
  placeOfRuntimeKey,
  randomSuffix,
  runtimeKeyOf,
  slugify,
} from '@/screens/workspace/workspace.helpers'
import type {
  Project,
  ResumeRecord,
  Tab,
} from '@/screens/workspace/workspace.types'

export const $projects = atom<Project[]>([])
const pendingWrites = new Set<Promise<void>>()

/** Finish prior saves before writing the current tree for restart. */
export async function saveProjectsForRestart(): Promise<void> {
  for (;;) {
    while (pendingWrites.size > 0) await Promise.allSettled(pendingWrites)
    const projects = $projects.get()
    await IPC.saveProjects(projects)
    if ($projects.get() === projects) return
  }
}

function persist(projects: Project[]): void {
  // Disk only. The WSS push is driven by `initProjectsSync`, which also
  // watches $tabMeta and $tabRecency; syncing from here too would send the
  // tree twice per mutation and without those two stores merged in.
  const write = IPC.saveProjects(projects)
  pendingWrites.add(write)
  void write.catch(() => {}).finally(() => pendingWrites.delete(write))
}

function arrayMove<T>(arr: T[], from: number, to: number): T[] {
  const result = [...arr]
  const [item] = result.splice(from, 1)
  result.splice(to, 0, item)
  return result
}

export function toggleExpanded(projectId: string): void {
  const updated = $projects
    .get()
    .map((p) =>
      p.id !== projectId ? p : { ...p, isExpanded: !(p.isExpanded !== false) },
    )
  $projects.set(updated)
  persist(updated)
}

export function reorderProjects(oldIndex: number, newIndex: number): void {
  const reordered = arrayMove($projects.get(), oldIndex, newIndex)
  $projects.set(reordered)
  persist(reordered)
}

export function reorderTabs(
  projectId: string,
  oldIndex: number,
  newIndex: number,
): void {
  const updated = $projects
    .get()
    .map((p) =>
      p.id !== projectId
        ? p
        : { ...p, tabs: arrayMove(p.tabs, oldIndex, newIndex) },
    )
  $projects.set(updated)
  persist(updated)
}

/**
 * Move a tab to another project. Its terminal, and whatever is running in it,
 * carries on untouched; navigation and recency are the caller's to follow
 * (see `moveTabToProject`).
 */
export function moveTab(move: TabMove): MovedTab | null {
  const moved = moveTabInTree($projects.get(), move)
  if (!moved) return null
  $projects.set(moved.projects)
  persist(moved.projects)
  return moved
}

export function removeProject(projectId: string): void {
  const projects = $projects.get()
  const project = projects.find((p) => p.id === projectId)
  if (project) {
    for (const tab of project.tabs) {
      IPC.closeTab(runtimeKeyOf(projectId, tab)).catch(() => {})
      // Symmetric with removeTab — otherwise the project's tabKeys
      // linger in $tabRecency / localStorage as ghosts. They'd be
      // filtered out of the palette's render but the surviving rows
      // would still see their idx-based rank shifted up (rank 1 live
      // tab appearing as rank 7 with 6 ghosts ahead of it).
      forgetTabRecency(makeTabKey(projectId, tab.id))
    }
  }
  const updated = projects.filter((p) => p.id !== projectId)
  $projects.set(updated)
  persist(updated)
}

export function removeTab(projectId: string, tabId: string): void {
  // Snapshot the tab into the closed-tab stack BEFORE we destroy it. Read
  // the cwd from $tabMeta first (latest OSC 7) and fall back to the tab's
  // own lastCwd (which only updates on persist) so reopen lands the user
  // back where they left off, not where the tab originally spawned.
  const project = $projects.get().find((p) => p.id === projectId)
  const tab = project?.tabs.find((t) => t.id === tabId)
  if (project && tab) {
    const meta = $tabMeta.get()[runtimeKeyOf(projectId, tab)]
    pushClosedTab({
      projectId,
      label: tab.label,
      cwd: meta?.cwd ?? tab.lastCwd,
      closedAt: Date.now(),
    })
  }

  IPC.closeTab(
    tab ? runtimeKeyOf(projectId, tab) : makeTabKey(projectId, tabId),
  ).catch(() => {})
  // Clear recency at the source so the sidebar / palette never reference
  // a dead tabKey. The palette also defensively filters orphan entries,
  // but cleaning here keeps localStorage bounded and ranks accurate.
  forgetTabRecency(makeTabKey(projectId, tabId))
  const updated = $projects
    .get()
    .map((p) =>
      p.id !== projectId
        ? p
        : { ...p, tabs: p.tabs.filter((t) => t.id !== tabId) },
    )
  $projects.set(updated)
  persist(updated)
}

export function addTab(projectId: string, inheritCwd?: string): Tab | null {
  const projects = $projects.get()
  const project = projects.find((p) => p.id === projectId)
  if (!project) return null
  const label = dedupeLabel(project.tabs.map((t) => t.label))
  const newTab: Tab = {
    id: freeTabId(projects, projectId, `${label}-${randomSuffix()}`),
    label,
    cmd: '',
    lastCwd: inheritCwd || undefined,
  }
  const updated = projects.map((p) =>
    p.id !== projectId ? p : { ...p, tabs: [...p.tabs, newTab] },
  )
  $projects.set(updated)
  persist(updated)
  return newTab
}

export function addProject(inheritCwd?: string): Project {
  const projects = $projects.get()
  const name = `Project ${projects.length + 1}`
  const id = freeProjectId(projects, slugify(name))
  const project: Project = {
    id,
    name,
    path: inheritCwd ?? '',
    isExpanded: true,
    tabs: [
      {
        id: 'shell',
        label: 'shell',
        cmd: '',
        lastCwd: inheritCwd || undefined,
      },
    ],
  }
  const updated = [...projects, project]
  $projects.set(updated)
  persist(updated)
  return project
}

export function renameProject(projectId: string, newName: string): void {
  const updated = $projects
    .get()
    .map((p) => (p.id === projectId ? { ...p, name: newName.trim() } : p))
  $projects.set(updated)
  persist(updated)
}

export function renameTab(
  projectId: string,
  tabId: string,
  newLabel: string,
): void {
  const updated = $projects.get().map((p) => {
    if (p.id !== projectId) return p
    return {
      ...p,
      tabs: p.tabs.map((t) =>
        t.id === tabId
          ? { ...t, label: newLabel.trim(), userRenamed: true }
          : t,
      ),
    }
  })
  $projects.set(updated)
  persist(updated)
}

/**
 * Restores a tab's label from the closed-tab history. Same persistence
 * as `renameTab` but does NOT flag `userRenamed` — reopen is replaying
 * whatever the tab had at close time (often an auto-generated dedupe
 * label), not an explicit user action.
 */
export function restoreTabLabel(
  projectId: string,
  tabId: string,
  label: string,
): void {
  const updated = $projects.get().map((p) =>
    p.id !== projectId
      ? p
      : {
          ...p,
          tabs: p.tabs.map((t) => (t.id !== tabId ? t : { ...t, label })),
        },
  )
  $projects.set(updated)
  persist(updated)
}

/**
 * Record what a tab is running, for the next start to read.
 *
 * A tab that is no longer in the tree is skipped rather than re-added: a
 * deliberate close drops the tab and its record together, and a write queued
 * just before that close must not bring either back.
 */
export function updateTabResume(
  tabKey: string,
  resume: ResumeRecord | null,
): void {
  const projects = $projects.get()
  const place = placeOfRuntimeKey(projects, tabKey)
  if (!place) return
  const { projectId, tabId } = place
  const updated = projects.map((p) => {
    if (p.id !== projectId) return p
    return {
      ...p,
      tabs: p.tabs.map((t) =>
        t.id === tabId ? { ...t, resume: resume ?? undefined } : t,
      ),
    }
  })
  $projects.set(updated)
  persist(updated)
}

export function updateTabCwd(tabKey: string, cwd: string): void {
  const place = placeOfRuntimeKey($projects.get(), tabKey)
  if (!place) return
  const { projectId, tabId } = place
  const updated = $projects.get().map((p) => {
    if (p.id !== projectId) return p
    return {
      ...p,
      tabs: p.tabs.map((t) => (t.id === tabId ? { ...t, lastCwd: cwd } : t)),
    }
  })
  $projects.set(updated)
  persist(updated)
}
