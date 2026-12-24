/** Copy for moving a tab to another project, by drag or from the menu. */

export const MOVE_TO_PROJECT = 'Move to project'
export const MOVE_HERE = 'Move here'
export const INVALID_DROP_HINT = 'Drop on a project to move the tab'
export const INVALID_PROJECT_DROP_HINT = 'Drop between projects to reorder'
export const STILL_STARTING_HINT = 'This tab is still starting'

/** Read by screen readers when a sidebar row has focus. */
export const DRAG_INSTRUCTIONS =
  'To move this row, press Space, use the arrow keys to choose where it goes, then press Space again to drop it or Escape to cancel.'

export function movedCopy(
  tab: string,
  project: string,
  position: number,
  total: number,
): string {
  return `Moved ${tab} to ${project}, position ${position} of ${total}`
}

export function pickedUpCopy(name: string): string {
  return `Picked up ${name}`
}

export function overCopy(
  name: string,
  project: string,
  position: number,
  total: number,
): string {
  return `${name} is over ${project}, position ${position} of ${total}`
}

export function notOverCopy(tab: string): string {
  return `${tab} is not over a project`
}

export function notMovedCopy(name: string): string {
  return `${name} was not moved`
}

export function projectPositionCopy(
  project: string,
  position: number,
  total: number,
): string {
  return `${project} is at position ${position} of ${total}`
}

export function projectMovedCopy(
  project: string,
  position: number,
  total: number,
): string {
  return `Moved ${project} to position ${position} of ${total}`
}

export function projectOverCopy(
  project: string,
  position: number,
  total: number,
): string {
  return `${project} is over position ${position} of ${total}`
}

export function notOverProjectsCopy(project: string): string {
  return `${project} is not over the project list`
}
