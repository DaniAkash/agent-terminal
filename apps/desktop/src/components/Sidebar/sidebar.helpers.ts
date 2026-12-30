import {
  type AgentReport,
  hasDangerFlag,
  resolveTabIcons,
  resolveTabLabel,
  type SessionNode,
} from '@agent-terminal/core-ui'
import { tabVisualInput, tabWireState } from '@/components/agent.helpers'
import type { TabMeta } from '@/modules/stores/$tabMeta'
import { makeTabKey, runtimeKeyOf } from '@/screens/workspace/workspace.helpers'
import type { Project, Tab } from '@/screens/workspace/workspace.types'

/** A tab's icon decision, in the node's own fields. */
function tabIcons(
  meta: TabMeta | undefined,
  isCurrent: boolean,
  now: number,
): Pick<SessionNode, 'visual' | 'program' | 'others' | 'programReport'> {
  const { visual, program, others, programReport } = resolveTabIcons(
    tabVisualInput(meta, isCurrent),
    now,
  )
  return { visual, program, others, programReport }
}

/** The project fields a session node reads, which is not the whole tree. */
export type SessionProject = Pick<Project, 'id' | 'name' | 'isExpanded'>

/**
 * What the agent said about its own turn, or nothing.
 *
 * `TabMeta` spreads the report across five sibling fields because that is
 * the shape the event payload arrives in; the shared model wants one
 * value so a surface can ask "did it say anything" in one place.
 */
function agentReport(meta: TabMeta | undefined): AgentReport | undefined {
  if (!meta) return undefined
  const report: AgentReport = {
    kind: meta.agentKind,
    title: meta.agentTitle,
    msg: meta.agentMessage,
    progress: meta.agentProgress,
    children: meta.agentChildren,
  }
  return Object.values(report).some((value) => value !== undefined)
    ? report
    : undefined
}

/**
 * The desktop's adapter onto the shared session model.
 *
 * Three stores hold what one `SessionNode` carries: `$projects` has the
 * tree, `$tabMeta` the runtime state, `$tabRecencyTimes` the stamps.
 * Flattening them here means every ordering and grouping rule above this
 * line is the same code the phone runs, and the only thing that differs
 * between the two apps is where the data was kept.
 */
export function toSessionNodes(args: {
  projects: Project[]
  tabMeta: Record<string, TabMeta>
  recencyTimes: Record<string, number>
  activeProjectId: string
  activeTabIds: Record<string, string>
  now: number
}): SessionNode[] {
  const activeTabId = args.activeTabIds[args.activeProjectId]

  const nodes: SessionNode[] = []
  for (const project of args.projects) {
    for (const tab of project.tabs) {
      nodes.push(
        sessionNode({
          project,
          tab,
          meta: args.tabMeta[runtimeKeyOf(project.id, tab)],
          isCurrent:
            project.id === args.activeProjectId && tab.id === activeTabId,
          // Recency is kept by place, which is what survives a restart.
          lastActiveAt: args.recencyTimes[makeTabKey(project.id, tab.id)],
          now: args.now,
        }),
      )
    }
  }
  return nodes
}

/**
 * One session, from the three stores that hold the pieces of it.
 *
 * Split out of the loop above so the sidebar's tree rows, which read the
 * stores directly and never go through the flattened list, still reach a
 * session the same way the list does. Two builders would be two chances
 * to describe the same tab differently.
 *
 * `lastActiveAt` is the caller's to supply: only the surfaces that order
 * by recency subscribe to the store holding it.
 */
export function sessionNode(args: {
  project: SessionProject
  tab: Tab
  meta: TabMeta | undefined
  isCurrent: boolean
  now: number
  lastActiveAt?: number | undefined
}): SessionNode {
  const { project, tab, meta, isCurrent } = args
  return {
    // The runtime key: every surface reads `$tabMeta` with it.
    key: runtimeKeyOf(project.id, tab),
    projectId: project.id,
    projectName: project.name,
    // undefined pre-dates the field, and those projects were expanded.
    projectExpanded: project.isExpanded !== false,
    tabId: tab.id,
    // Resolved here so every surface shows one string for one tab.
    label: resolveTabLabel(tab, meta?.cwd),
    lastActiveAt: args.lastActiveAt,
    isCurrent,
    ...tabIcons(meta, isCurrent, args.now),
    cwd: meta?.cwd,
    report: agentReport(meta),
  }
}

/** What a collapsed project row summarises about the tabs it hides. */
export type ProjectSignals = {
  awaiting: boolean
  running: boolean
  danger: boolean
}

/**
 * The aggregate a collapsed project row shows in place of its tabs.
 *
 * `awaiting` goes through the same wire state the tab's own glyph and the
 * phone use, so the row never claims a question the tab icon does not show.
 */
export function projectSignals(
  project: Pick<Project, 'id' | 'tabs'>,
  tabMeta: Record<string, TabMeta>,
): ProjectSignals {
  const signals: ProjectSignals = {
    awaiting: false,
    running: false,
    danger: false,
  }
  for (const tab of project.tabs) {
    const meta = tabMeta[runtimeKeyOf(project.id, tab)]
    if (!meta) continue
    if (tabWireState(meta) === 'awaiting') signals.awaiting = true
    if (meta.status === 'running') signals.running = true
    if (meta.type === 'agent' && hasDangerFlag(meta.agentCmd)) {
      signals.danger = true
    }
  }
  return signals
}
