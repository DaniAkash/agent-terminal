import {
  makeTabKey,
  randomSuffix,
  runtimeKeyOf,
} from '@/screens/workspace/workspace.helpers'
import type { Project, Tab } from '@/screens/workspace/workspace.types'

/**
 * Every key a tab in the tree is known by: its place and the key its terminal
 * runs under. `except` leaves out the tab whose terminal runs under that key,
 * so a tab never collides with itself.
 */
export function keysInUse(
  projects: readonly Project[],
  except?: string,
): Set<string> {
  const keys = new Set<string>()
  for (const project of projects) {
    for (const tab of project.tabs) {
      const runtimeKey = runtimeKeyOf(project.id, tab)
      if (runtimeKey === except) continue
      keys.add(runtimeKey)
      keys.add(makeTabKey(project.id, tab.id))
    }
  }
  return keys
}

const MAX_TRIES = 32

/**
 * A tab id in `projectId` whose place no other tab is known by.
 *
 * Ids are only unique within a project, and a moved tab's terminal keeps the
 * key of the place it left. A new or moved tab whose place equalled either
 * would share a PTY, a `$tabMeta` entry and every agent hook report with the
 * other tab, so `candidate` is kept only when it is free.
 */
export function freeTabId(
  projects: readonly Project[],
  projectId: string,
  candidate: string,
  options: { except?: string; suffix?: () => string } = {},
): string {
  const taken = keysInUse(projects, options.except)
  const suffix = options.suffix ?? randomSuffix
  let id = candidate
  for (let i = 0; taken.has(makeTabKey(projectId, id)); i += 1) {
    id = i < MAX_TRIES ? `${candidate}-${suffix()}` : `${candidate}-${i}`
  }
  return id
}

/**
 * A project id for a new project named `name`. Its first tab is always
 * `shell`, so the place that tab would have must be free too.
 */
export function freeProjectId(
  projects: readonly Project[],
  slug: string,
  suffix: () => string = randomSuffix,
): string {
  const taken = keysInUse(projects)
  const used = new Set(projects.map((p) => p.id))
  let id = `${slug}-${suffix()}`
  for (let i = 0; used.has(id) || taken.has(makeTabKey(id, 'shell')); i += 1) {
    id = i < MAX_TRIES ? `${slug}-${suffix()}` : `${slug}-${suffix()}-${i}`
  }
  return id
}

export type TabMove = {
  fromProjectId: string
  tabId: string
  toProjectId: string
  /** Position in the destination before the tab arrives; the end if absent. */
  toIndex?: number
  /** Open the destination so the moved tab's row shows, for the active tab. */
  reveal?: boolean
}

export type MovedTab = {
  projects: Project[]
  /** The tab's id in its new project, which differs only on a collision. */
  tabId: string
  /** The key its terminal runs under, the same before and after. */
  runtimeKey: string
  /** Its position in the new project. */
  index: number
}

/**
 * The tree with one tab moved to another project, or null when there is
 * nothing to move.
 *
 * The tab object travels whole, so its label, `lastCwd`, `userRenamed` and
 * resume record go with it. Its terminal keeps its key: `runtimeKey` is set
 * to the key it had, and dropped again when the tab lands back on the place
 * that key names.
 */
export function moveTabInTree(
  projects: readonly Project[],
  move: TabMove,
  suffix?: () => string,
): MovedTab | null {
  if (move.fromProjectId === move.toProjectId) return null
  const from = projects.find((p) => p.id === move.fromProjectId)
  const to = projects.find((p) => p.id === move.toProjectId)
  const tab = from?.tabs.find((t) => t.id === move.tabId)
  if (!from || !to || !tab) return null

  const runtimeKey = runtimeKeyOf(from.id, tab)
  const tabId = freeTabId(projects, to.id, tab.id, {
    except: runtimeKey,
    suffix,
  })
  const { runtimeKey: _previous, ...rest } = tab
  const moved: Tab =
    makeTabKey(to.id, tabId) === runtimeKey
      ? { ...rest, id: tabId }
      : { ...rest, id: tabId, runtimeKey }
  const index = Math.min(
    Math.max(move.toIndex ?? to.tabs.length, 0),
    to.tabs.length,
  )
  const destination = [...to.tabs]
  destination.splice(index, 0, moved)

  return {
    projects: projects.map((p) => {
      if (p.id === from.id) {
        return { ...p, tabs: p.tabs.filter((t) => t.id !== tab.id) }
      }
      if (p.id === to.id) {
        return {
          ...p,
          tabs: destination,
          ...(move.reveal ? { isExpanded: true } : {}),
        }
      }
      return p
    }),
    tabId,
    runtimeKey,
    index,
  }
}

/**
 * The tab a project shows once `tabId` leaves it: the one before it, else the
 * first left, else none. The same rule closing a tab uses.
 */
export function neighbourAfterLeaving(
  project: Pick<Project, 'tabs'>,
  tabId: string,
): string {
  const idx = project.tabs.findIndex((t) => t.id === tabId)
  const remaining = project.tabs.filter((t) => t.id !== tabId)
  return remaining[Math.max(0, idx - 1)]?.id ?? remaining[0]?.id ?? ''
}
