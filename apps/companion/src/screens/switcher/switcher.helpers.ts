import {
  type AgentBlockedKind,
  type AgentChildReport,
  type AgentGlyphState,
  type AgentReport,
  ageBuckets,
  groupByWorkspace,
  orderByRecency,
  rawTabId,
  type SessionNode,
  type SessionRow,
  toRecentRows,
  type WorkspaceGroup,
} from '@agent-terminal/core-ui'
import type {
  AgentChild,
  ProjectSummary,
  TabSummary,
} from '@/modules/wss/protocol.gen'
import { sessionLabel } from '@/screens/tab/tab-label.helpers'
import { tabVisualFor } from '@/screens/tab/tab-status.helpers'

/**
 * The phone's adapter onto the shared session model.
 *
 * One `ProjectSummary[]` holds everything, where the desktop spreads the
 * same facts across three stores. Flattening it here is all this app has
 * to do: the ordering and grouping above this line are the functions the
 * sidebar runs.
 */
export function toSessionNodes(
  projects: readonly ProjectSummary[],
  currentKey: string | undefined,
  now: number,
): SessionNode[] {
  const nodes: SessionNode[] = []
  for (const project of projects) {
    for (const tab of project.tabs) {
      const isCurrent = tab.tab_id === currentKey
      nodes.push({
        // Already composed by Rust; passing it through makeTabKey again
        // would yield `p1:p1:claude`, matching no route and no desktop key.
        key: tab.tab_id,
        projectId: project.project_id,
        projectName: project.name,
        projectPinned: project.pinned ?? false,
        projectExpanded: project.is_expanded,
        tabId: rawTabId(project.project_id, tab.tab_id),
        label: sessionLabel(tab),
        pinned: tab.pinned ?? false,
        lastActiveAt: tab.last_active_at,
        isCurrent,
        visual: tabVisualFor(tab, now, isCurrent),
        cwd: tab.cwd ?? tab.last_cwd,
        report: agentReport(tab),
      })
    }
  }
  return nodes
}

/**
 * What the agent said about its own turn, gathered off the summary.
 *
 * `TabSummary` carries the report as five sibling fields because that is
 * the shape the wire has; the shared model wants one value, so a surface
 * can ask whether the agent said anything at all in one place rather than
 * five. Undefined means it said nothing, which is every agent that does
 * not report program status.
 */
function agentReport(tab: TabSummary): AgentReport | undefined {
  const report: AgentReport = {
    kind: asBlockedKind(tab.agent_kind),
    title: tab.agent_title,
    msg: tab.agent_msg,
    progress: tab.agent_progress,
    children: tab.agent_children?.map(childReport),
  }
  return Object.values(report).some((value) => value !== undefined)
    ? report
    : undefined
}

function childReport(child: AgentChild): AgentChildReport {
  return {
    id: child.id,
    state: asGlyphState(child.state),
    title: child.title,
    msg: child.msg,
    progress: child.progress,
    updatedAt: child.updated_at,
  }
}

const BLOCKED_KINDS: readonly string[] = ['permission', 'question', 'auth']
const GLYPH_STATES: readonly string[] = [
  'idle',
  'in-progress',
  'awaiting',
  'completed',
  'error',
]

/**
 * Both of these arrive as plain strings, and a newer desktop can name a
 * reason or a state this build has never heard of. An unknown reason is
 * no reason and an unknown state is idle, neither of which takes out a
 * list the user is trying to scroll.
 */
function asBlockedKind(
  value: string | undefined,
): AgentBlockedKind | undefined {
  return value !== undefined && BLOCKED_KINDS.includes(value)
    ? (value as AgentBlockedKind)
    : undefined
}

function asGlyphState(value: string): AgentGlyphState {
  return GLYPH_STATES.includes(value) ? (value as AgentGlyphState) : 'idle'
}

/** The flat recency list, with sessions never opened dropped. */
export function recentSessions(nodes: SessionNode[]): SessionRow[] {
  return toRecentRows(orderByRecency(nodes))
}

/** The workspace tree, pinned first, exactly as the sidebar orders it. */
export function workspaceGroups(nodes: SessionNode[]): WorkspaceGroup[] {
  return groupByWorkspace(nodes)
}

/**
 * Compact age for a row. Deliberately coarse: the useful question is
 * "minutes or days", never the exact second.
 *
 * Shorter wording than the desktop palette's, because this sits in a
 * narrow right-aligned column. The arithmetic behind both is shared.
 */
export function relativeAge(
  lastActiveAt: number | undefined,
  now: number,
): string {
  const age = ageBuckets(now, lastActiveAt)
  if (age === null) return ''
  if (age.seconds < 45) return 'now'
  if (age.minutes < 60) return `${Math.max(age.minutes, 1)}m`
  if (age.hours < 24) return `${age.hours}h`
  return `${age.days}d`
}

/**
 * The age as a screen reader should hear it.
 *
 * The column reads as a duration, so it needs "ago" after it, except for
 * "now", where appending produced "now ago".
 */
export function spokenAge(age: string): string {
  if (age === '') return ''
  if (age === 'now') return ', just now'
  return `, ${age} ago`
}

/** The agent's display name, or null for a shell. */
export function agentName(visual: SessionNode['visual']): string | null {
  if (visual.kind !== 'agent') return null
  return visual.art?.brand.displayName ?? visual.agentId
}

/**
 * Everything a session row shows, spoken.
 *
 * Pure, and here rather than in the component, because what a screen
 * reader hears is as much a part of the row's content as its text and
 * deserves the same test coverage.
 *
 * `pinned` is passed rather than read off the node, because the pin only
 * means something in the Workspaces view: Recent orders by recency, so a
 * pin announced there would describe a rule that view does not use. The
 * row that shows no pin must not speak one either.
 */
export function rowSpokenLabel(
  node: SessionNode,
  age: string,
  pinned = false,
): string {
  const who = agentName(node.visual)
  const prefix = who ? `${who}, ` : ''
  const danger = node.visual.showDanger ? ', all permissions enabled' : ''
  const pin = pinned ? ', pinned' : ''
  return `${node.label}, ${prefix}${node.visual.label}${danger}${pin}, in ${node.projectName}${spokenAge(age)}`
}
