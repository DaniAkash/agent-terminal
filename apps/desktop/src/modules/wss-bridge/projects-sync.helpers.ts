import type { WireTabState } from '@agent-terminal/core-ui'
import {
  tabAgentIdentity,
  tabProgramKey,
  tabWireState,
} from '@/components/agent.helpers'
import type {
  AgentBlockedKind,
  AgentChild,
  TabMeta,
} from '@/modules/stores/$tabMeta'
import { makeTabKey, runtimeKeyOf } from '@/screens/workspace/workspace.helpers'
import type { Project, Tab } from '@/screens/workspace/workspace.types'

/**
 * Chars of an agent's one-line status that cross the wire.
 *
 * The protocol allows 2048 bytes per message and the desktop keeps all of
 * it, but this rides the projects-sync frame: every tab of every project
 * on every change. Matches the truncation the notification bodies
 * already use, so the phone never shows a longer line than the Mac did.
 */
const WIRE_MSG_CHARS = 200

/**
 * Wire-facing status string, shared with `TabSummary.agent_state` in
 * Rust and with the glyph derivation in `@agent-terminal/core-ui`.
 */
export type SyncAgentState = WireTabState

export type SyncTab = Tab & {
  agentState?: SyncAgentState
  agentStateAt?: number
  lastActiveAt?: number
  agentId?: string
  fullPermissions?: boolean
  agentKind?: AgentBlockedKind
  agentTitle?: string
  agentMsg?: string
  agentProgress?: number
  agentChildren?: AgentChild[]
  program?: string
}

export type SyncProject = Omit<Project, 'tabs'> & { tabs: SyncTab[] }

/**
 * What the desktop sends for a tab's state.
 *
 * A re-export of the adapter the desktop also DRAWS from, not a parallel
 * implementation. Sending one derivation while rendering another is how
 * two apps end up disagreeing about the same session while each stays
 * internally consistent, so there is deliberately only one.
 */
export const resolveSyncAgentState = tabWireState

/** Likewise for the agent id and the permissions verdict. */
export const resolveSyncAgentIdentity = tabAgentIdentity

export interface AgentStateStamp {
  state: SyncAgentState
  at: number
}

/**
 * Record when each tab's wire state last changed.
 *
 * The renderer has no such timestamp to borrow. `doneAt` marks shell
 * completion and is cleared once the done dot stops lingering, so it can
 * neither describe an `awaiting` turn nor outlive a finished one. Since the
 * wire value is derived here, this is the only place that can see it change.
 *
 * Keys are rebuilt from the tree each pass, so a closed tab's stamp is
 * dropped rather than kept alive. A desktop restart stamps everything with
 * the first sync's clock, the earliest moment it can honestly claim.
 */
export function stampAgentStates(
  projects: Project[],
  meta: Record<string, TabMeta>,
  previous: Record<string, AgentStateStamp>,
  now: number,
): Record<string, AgentStateStamp> {
  const next: Record<string, AgentStateStamp> = {}
  for (const project of projects) {
    for (const tab of project.tabs) {
      const key = runtimeKeyOf(project.id, tab)
      const state = resolveSyncAgentState(meta[key])
      if (state === undefined) continue
      const prior = previous[key]
      next[key] = prior?.state === state ? prior : { state, at: now }
    }
  }
  return next
}

/**
 * Clip a status line to what the wire carries. Code points rather than
 * UTF-16 units, so a truncation can never split a surrogate pair and send
 * half an emoji.
 */
export function clipForWire(
  msg: string | undefined,
  max = WIRE_MSG_CHARS,
): string | undefined {
  if (msg === undefined) return undefined
  const points = [...msg]
  return points.length <= max ? msg : points.slice(0, max).join('')
}

/**
 * What the agent itself reported about this tab, clipped for the frame.
 *
 * Children are passed through as the agent's own records rather than
 * re-derived, with only their status lines clipped: the desktop and the
 * phone must describe the same subagent the same way.
 */
function agentReportFor(meta: TabMeta | undefined): Partial<SyncTab> {
  if (!meta) return {}
  return {
    agentKind: meta.agentKind,
    agentTitle: meta.agentTitle,
    agentMsg: clipForWire(meta.agentMessage),
    agentProgress: meta.agentProgress,
    agentChildren: meta.agentChildren?.map((child) => ({
      ...child,
      msg: clipForWire(child.msg),
    })),
  }
}

/**
 * Merge the renderer-only stores into the tree sent to Rust. Pure so the
 * merge is testable without a Tauri host.
 *
 * Runtime state is read by the tab's runtime key and recency by its place.
 * A moved tab's `runtimeKey` rides along on the spread, which is how Rust
 * finds the terminal behind the tab's new place.
 */
export function buildSyncPayload(
  projects: Project[],
  meta: Record<string, TabMeta>,
  recencyTimes: Record<string, number>,
  agentStateStamps: Record<string, AgentStateStamp>,
): SyncProject[] {
  return projects.map((project) => ({
    ...project,
    tabs: project.tabs.map((tab) => {
      const key = runtimeKeyOf(project.id, tab)
      const tabMeta = meta[key]
      return {
        ...tab,
        agentState: resolveSyncAgentState(tabMeta),
        agentStateAt: agentStateStamps[key]?.at,
        lastActiveAt: recencyTimes[makeTabKey(project.id, tab.id)],
        ...resolveSyncAgentIdentity(tabMeta),
        ...agentReportFor(tabMeta),
        program: tabProgramKey(tabMeta),
      }
    }),
  }))
}
