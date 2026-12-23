import { moveTabToProject } from '@/modules/stores/$navigation'
import { $projects, reorderTabs } from '@/modules/stores/$projects'
import { $tabMeta, type TabMeta } from '@/modules/stores/$tabMeta'
import { announce } from '@/modules/stores/$tabMoveAnnouncement'
import {
  type DropTarget,
  landingFor,
} from '@/modules/tab-move/drop-target.helpers'
import {
  movedCopy,
  notOverCopy,
  overCopy,
} from '@/modules/tab-move/tab-move.copy'
import {
  resolveTabLabel,
  runtimeKeyOf,
} from '@/screens/workspace/workspace.helpers'
import type { Project } from '@/screens/workspace/workspace.types'

type Dragged = { projectId: string; tabId: string }

/** The name a tab is read out by: the label its row shows. */
export function tabLabelOf(
  projects: readonly Project[],
  tabMeta: Readonly<Record<string, TabMeta>>,
  { projectId, tabId }: Dragged,
): string {
  const tab = projects
    .find((p) => p.id === projectId)
    ?.tabs.find((t) => t.id === tabId)
  if (!tab) return tabId
  return resolveTabLabel(tab, tabMeta[runtimeKeyOf(projectId, tab)]?.cwd)
}

/** What a screen reader hears while a tab is carried over `target`. */
export function targetAnnouncement(
  projects: readonly Project[],
  dragged: Dragged,
  target: DropTarget | null,
  label: string,
): string {
  if (!target) return notOverCopy(label)
  const landing = landingFor(projects, dragged, target)
  if (landing) {
    const name = projects.find((p) => p.id === landing.toProjectId)?.name ?? ''
    return overCopy(label, name, landing.position, landing.total)
  }
  const source = projects.find((p) => p.id === dragged.projectId)
  const at = source?.tabs.findIndex((t) => t.id === dragged.tabId) ?? -1
  return overCopy(label, source?.name ?? '', at + 1, source?.tabs.length ?? 0)
}

/**
 * Put a tab at `toIndex` in `toProjectId`, reordering when it is already
 * there, and say where it ended up. Returns its runtime key, which is how
 * its row is found again, or null when nothing moved.
 */
export function moveTabAndAnnounce(
  dragged: Dragged,
  toProjectId: string,
  toIndex?: number,
): string | null {
  const projects = $projects.get()
  const label = tabLabelOf(projects, $tabMeta.get(), dragged)
  const source = projects.find((p) => p.id === dragged.projectId)
  const tab = source?.tabs.find((t) => t.id === dragged.tabId)
  if (!source || !tab) return null
  const runtimeKey = runtimeKeyOf(source.id, tab)

  if (toProjectId === source.id) {
    const from = source.tabs.indexOf(tab)
    const to = toIndex ?? source.tabs.length - 1
    if (to === from) return null
    reorderTabs(source.id, from, to)
    announce(movedCopy(label, source.name, to + 1, source.tabs.length))
    return runtimeKey
  }

  const moved = moveTabToProject(source.id, tab.id, toProjectId, toIndex)
  const destination = moved?.projects.find((p) => p.id === toProjectId)
  if (!moved || !destination) return null
  announce(
    movedCopy(
      label,
      destination.name,
      moved.index + 1,
      destination.tabs.length,
    ),
  )
  return runtimeKey
}
