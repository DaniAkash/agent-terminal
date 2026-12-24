import {
  type ProjectDropTarget,
  projectLandingFor,
} from '@/modules/tab-move/project-drop.helpers'
import {
  notMovedCopy,
  notOverProjectsCopy,
  projectMovedCopy,
  projectOverCopy,
} from '@/modules/tab-move/tab-move.copy'
import type { Project } from '@/screens/workspace/workspace.types'

function nameOf(projects: readonly Project[], projectId: string): string {
  return projects.find((p) => p.id === projectId)?.name ?? projectId
}

/** What a screen reader hears while a project is carried over `target`. */
export function projectTargetAnnouncement(
  projects: readonly Project[],
  draggedId: string,
  target: ProjectDropTarget | null,
): string {
  const name = nameOf(projects, draggedId)
  if (!target) return notOverProjectsCopy(name)
  const landing = projectLandingFor(projects, draggedId, target)
  const position = landing
    ? landing.position
    : projects.findIndex((p) => p.id === draggedId) + 1
  return projectOverCopy(name, position, projects.length)
}

/** What a screen reader hears when a project is dropped on `target`. */
export function projectDropAnnouncement(
  projects: readonly Project[],
  draggedId: string,
  target: ProjectDropTarget | null,
): string {
  const name = nameOf(projects, draggedId)
  const landing = projectLandingFor(projects, draggedId, target)
  return landing
    ? projectMovedCopy(name, landing.position, landing.total)
    : notMovedCopy(name)
}
