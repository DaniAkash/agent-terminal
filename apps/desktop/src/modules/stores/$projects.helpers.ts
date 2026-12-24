import type { Project, Tab } from '@/screens/workspace/workspace.types'

type WithLegacyPin<T> = T & { pinned?: boolean }

/** A project as a `projects.json` written before pinning was removed may hold it. */
export type StoredProject = WithLegacyPin<Omit<Project, 'tabs'>> & {
  tabs: WithLegacyPin<Tab>[]
}

/**
 * The project tree read back from disk, with the retired `pinned` field
 * dropped from projects and tabs so it is never written again.
 *
 * Pinned items used to be drawn first. Every writer kept the stored order
 * pinned-first, so the stable sort here is normally a no-op; doing it once
 * on read means a file that drifted from that still opens in the order it
 * was last shown.
 */
export function projectsFromDisk(saved: readonly StoredProject[]): Project[] {
  return pinnedFirst(saved).map(({ pinned: _pinned, tabs, ...project }) => ({
    ...project,
    tabs: pinnedFirst(tabs).map(
      ({ pinned: _tabPinned, runtimeKey: _runtimeKey, ...tab }) => tab,
    ),
  }))
}

/**
 * The tree as it is written to `projects.json`, without the runtime keys.
 *
 * A runtime key names a terminal that ends with this run of the app. Left on
 * disk it would send the next launch's terminal to the key a moved tab had
 * before the restart, which the source project may by then be using.
 */
export function projectsForDisk(projects: readonly Project[]): Project[] {
  return projects.map((project) => ({
    ...project,
    tabs: project.tabs.map(({ runtimeKey: _runtimeKey, ...tab }) => tab),
  }))
}

function pinnedFirst<T extends { pinned?: boolean }>(items: readonly T[]): T[] {
  return [
    ...items.filter((item) => item.pinned === true),
    ...items.filter((item) => item.pinned !== true),
  ]
}
