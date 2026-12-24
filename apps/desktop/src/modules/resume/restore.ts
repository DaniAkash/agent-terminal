/**
 * Bringing a tab back as the program it was running.
 *
 * This side decides only whether to ask. What may actually come back is a
 * question about flags, session stores and the filesystem, all of which are
 * on the Rust side, so the records go over as they were written and the
 * answer comes back as a program that started or a reason it did not.
 *
 * Two things happen here that cannot happen there. The records of every tab
 * in the project are gathered, because deciding which of two tabs reopens a
 * shared conversation needs both of them. And the attempt is written down
 * before it is made, so a restore that takes the app down with it is never
 * tried twice.
 */

import {
  IPC,
  type OpenedTab,
  type PtyDataCallback,
} from '@/modules/ipc/commands'
import { resumeEnabled } from '@/modules/resume/preferences'
import { clearResumeAttempt, markResumeAttempt } from '@/modules/resume/store'
import { $projects } from '@/modules/stores/$projects'
import {
  placeOfRuntimeKey,
  runtimeKeyOf,
} from '@/screens/workspace/workspace.helpers'
import type { Project, Tab } from '@/screens/workspace/workspace.types'

/** One tab's record, in the shape the Rust side reads. */
export type TabRecord = {
  tabId: string
  record: NonNullable<Tab['resume']>
}

/**
 * Whether this tab may be asked to come back, which is a different question
 * from whether it can: a record that passes here can still be refused on
 * every ground the recipe knows about.
 */
export function mayResume(
  project: Project,
  tab: Tab,
  globallyEnabled: boolean,
): boolean {
  if (!tab.resume) return false
  if (!globallyEnabled) return false
  if (project.resumeEnabled === false) return false
  return tab.resumeAttempt !== tab.resume.recordedAt
}

/**
 * Every record in a project, keyed by the runtime key a PTY is opened under,
 * so the ids the collision check compares are the ids the rest of the app
 * uses.
 */
export function projectRecords(project: Project): TabRecord[] {
  return project.tabs.flatMap((tab) =>
    tab.resume
      ? [{ tabId: runtimeKeyOf(project.id, tab), record: tab.resume }]
      : [],
  )
}

/**
 * Tabs brought back at launch in this run of the app. Their program is
 * already running when the tab is first opened, and by then it has usually
 * rewritten the tab's record, so claiming on open would spend the new record
 * and the tab could not come back after the next crash.
 */
const startedAtLaunch = new Set<string>()

/**
 * Spend this tab's one attempt and hand back what Rust needs to decide, or
 * nothing when the tab must come back as a plain shell.
 *
 * A marker that cannot be written is a marker that cannot be trusted, so a
 * failed write refuses the resume rather than making an attempt nothing would
 * remember.
 */
export async function claimResume(
  projectId: string,
  tabId: string,
): Promise<TabRecord[] | null> {
  const project = $projects.get().find((p) => p.id === projectId)
  const tab = project?.tabs.find((t) => t.id === tabId)
  if (!project || !tab) return null
  const tabKey = runtimeKeyOf(projectId, tab)
  if (startedAtLaunch.has(tabKey) || !tab.resume) return null
  if (!mayResume(project, tab, resumeEnabled())) return null

  try {
    await markResumeAttempt(tabKey, tab.resume.recordedAt)
  } catch {
    return null
  }
  return projectRecords(project)
}

/**
 * Open a tab, bringing it back as its recorded program when it may.
 *
 * A refusal gives the attempt back, as it does at launch: nothing started, so
 * nothing can have crashed. Keeping it would stop the tab trying again once a
 * rule is fixed or a directory is back, and on every later launch it would
 * come back as a plain shell without saying why.
 */
export async function openResumedTab(
  tabKey: string,
  projectId: string,
  tabId: string,
  cwd: string | undefined,
  projectPath: string,
  onData: PtyDataCallback,
): Promise<OpenedTab> {
  const records = await claimResume(projectId, tabId)
  const opened = await IPC.openTab(tabKey, cwd, projectPath, records, onData)
  if (records && opened.resumeRefused) clearResumeAttempt(tabKey)
  return opened
}

/**
 * Bring back the tabs marked to come back at launch, before anyone opens
 * them.
 *
 * Sequential rather than parallel: each claim writes the tree, and a batch of
 * dev servers all starting in the same instant is not worth racing the file
 * they are all recorded in.
 */
export async function restoreEagerTabs(): Promise<void> {
  const queued = $projects
    .get()
    .flatMap((project) =>
      project.tabs
        .filter((tab) => tab.resumeEager)
        .map((tab) => runtimeKeyOf(project.id, tab)),
    )
  for (const tabKey of queued) {
    // A queued tab can be moved to another project before its turn; its
    // runtime key stays fixed, so look up where it is now.
    const place = placeOfRuntimeKey($projects.get(), tabKey)
    if (!place) continue
    const records = await claimResume(place.projectId, place.tabId)
    if (!records) continue
    const refused = await IPC.resumeTab(tabKey, records).catch(() => null)
    // Nothing started, so nothing can have crashed, and the reason is only
    // readable on the path that opens the tab. Give the attempt back.
    if (refused) clearResumeAttempt(tabKey)
    else startedAtLaunch.add(tabKey)
  }
}
