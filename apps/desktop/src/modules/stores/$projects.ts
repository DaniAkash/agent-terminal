import { atom } from 'nanostores'
import { IPC } from '@/modules/ipc/commands'
import { pushClosedTab } from '@/modules/stores/$closedTabs'
import { $tabMeta } from '@/modules/stores/$tabMeta'
import { forgetTabRecency } from '@/modules/stores/$tabRecency'
import {
  dedupeLabel,
  makeTabKey,
  randomSuffix,
  slugify,
} from '@/screens/workspace/workspace.helpers'
import type {
  Project,
  ResumeRecord,
  Tab,
} from '@/screens/workspace/workspace.types'

export const $projects = atom<Project[]>([])

function persist(projects: Project[]): void {
  // Disk only. The WSS push is driven by `initProjectsSync`, which also
  // watches $tabMeta and $tabRecency; syncing from here too would send the
  // tree twice per mutation and without those two stores merged in.
  IPC.saveProjects(projects).catch(() => {})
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

export function setProjectPinned(projectId: string, pinned: boolean): void {
  const updated = $projects
    .get()
    .map((p) => (p.id === projectId ? { ...p, pinned } : p))
  const sorted = [
    ...updated.filter((p) => p.pinned),
    ...updated.filter((p) => !p.pinned),
  ]
  $projects.set(sorted)
  persist(sorted)
}

export function setTabPinned(
  projectId: string,
  tabId: string,
  pinned: boolean,
): void {
  const updated = $projects.get().map((p) => {
    if (p.id !== projectId) return p
    const tabs = p.tabs.map((t) => (t.id === tabId ? { ...t, pinned } : t))
    const sorted = [
      ...tabs.filter((t) => t.pinned),
      ...tabs.filter((t) => !t.pinned),
    ]
    return { ...p, tabs: sorted }
  })
  $projects.set(updated)
  persist(updated)
}

export function toggleProjectPin(projectId: string): void {
  const project = $projects.get().find((p) => p.id === projectId)
  if (!project) return
  setProjectPinned(projectId, !project.pinned)
}

export function toggleTabPin(projectId: string, tabId: string): void {
  const tab = $projects
    .get()
    .find((p) => p.id === projectId)
    ?.tabs.find((t) => t.id === tabId)
  if (!tab) return
  setTabPinned(projectId, tabId, !tab.pinned)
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
  const updated = $projects.get().map((p) => {
    if (p.id !== projectId) return p
    const ordered = [
      ...p.tabs.filter((t) => t.pinned),
      ...p.tabs.filter((t) => !t.pinned),
    ]
    return { ...p, tabs: arrayMove(ordered, oldIndex, newIndex) }
  })
  $projects.set(updated)
  persist(updated)
}

export function removeProject(projectId: string): void {
  const projects = $projects.get()
  const project = projects.find((p) => p.id === projectId)
  if (project) {
    for (const tab of project.tabs) {
      const tabKey = makeTabKey(projectId, tab.id)
      IPC.closeTab(tabKey).catch(() => {})
      // Symmetric with removeTab — otherwise the project's tabKeys
      // linger in $tabRecency / localStorage as ghosts. They'd be
      // filtered out of the palette's render but the surviving rows
      // would still see their idx-based rank shifted up (rank 1 live
      // tab appearing as rank 7 with 6 ghosts ahead of it).
      forgetTabRecency(tabKey)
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
    const meta = $tabMeta.get()[makeTabKey(projectId, tabId)]
    pushClosedTab({
      projectId,
      label: tab.label,
      cwd: meta?.cwd ?? tab.lastCwd,
      closedAt: Date.now(),
    })
  }

  IPC.closeTab(makeTabKey(projectId, tabId)).catch(() => {})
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
    id: `${label}-${randomSuffix()}`,
    label,
    cmd: '',
    pinned: false,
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
  const id = `${slugify(name)}-${randomSuffix()}`
  const project: Project = {
    id,
    name,
    path: inheritCwd ?? '',
    pinned: false,
    isExpanded: true,
    tabs: [
      {
        id: 'shell',
        label: 'shell',
        cmd: '',
        pinned: false,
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
  const [projectId, tabId] = tabKey.split(':')
  if (!projectId || !tabId) return
  const projects = $projects.get()
  const present = projects.some(
    (p) => p.id === projectId && p.tabs.some((t) => t.id === tabId),
  )
  if (!present) return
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
  const [projectId, tabId] = tabKey.split(':')
  if (!projectId || !tabId) return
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
