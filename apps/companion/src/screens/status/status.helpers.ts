import {
  type AgentChildReport,
  type AgentReport,
  previewChildren,
  previewStatus,
  type TabVisual,
} from '@agent-terminal/core-ui'
import type {
  ProjectSummary,
  TabStateSummary,
} from '@/modules/wss/protocol.gen'
import {
  relativeAge,
  toSessionNodes,
} from '@/screens/switcher/switcher.helpers'
import { sessionLabel } from '@/screens/tab/tab-label.helpers'
import { tabVisualFor } from '@/screens/tab/tab-status.helpers'

export interface StatusField {
  label: string
  value: string
  mono: boolean
}

export interface SessionStatus {
  label: string
  visual: TabVisual
  /**
   * "running", "needs approval", and so on, plus how long it has been
   * that way. Where the agent named a reason for waiting, that reason is
   * the word: "needs you" is true of all three and useful for none.
   */
  state: string
  /** Subagents out right now, and how many did not fit. */
  children: AgentChildReport[]
  childOverflow: number
  fields: StatusField[]
}

/** Shown when a field has nothing behind it, rather than an empty row. */
export const UNSET = 'not set'

/**
 * Everything the status sheet shows, derived in one pure place.
 *
 * Only what the wire actually carries appears here. The desktop status bar
 * reports more than this protocol does, and inventing the rest would make
 * the sheet look complete while being wrong.
 *
 * `tab_state` is preferred over the tree where both have a field: the tree
 * is a periodic snapshot, while `tab_state` is pushed when it changes.
 */
export function sessionStatus(
  project: ProjectSummary | undefined,
  tabId: string,
  state: TabStateSummary | undefined,
  now: number,
): SessionStatus | null {
  const tab = project?.tabs.find((t) => t.tab_id === tabId)
  if (!tab) return null

  const visual = tabVisualFor(tab, now, true)
  const since = relativeAge(tab.agent_state_at, now)
  const ports = state?.ports ?? []
  // Through the same adapter the session list uses, so the sheet and the
  // row it was opened from describe one turn the same way.
  const node = project
    ? toSessionNodes([project], tabId, now).find((n) => n.key === tabId)
    : undefined
  const { rows, overflow } = previewChildren(visual, node?.report)
  // A report carrying nothing but the kind resolves to the state word
  // alone, which is exactly what the header wants.
  const word = previewStatus(visual, { kind: node?.report?.kind })
  const activity = activityLine(node?.report)

  return {
    label: sessionLabel(tab, state?.cwd),
    visual,
    state: since ? `${word} · ${since}` : word,
    children: rows,
    childOverflow: overflow,
    fields: [
      // A row rather than a line of its own, so the sheet stays one list
      // and the component gains no branch for a field most agents cannot
      // fill. Omitted rather than "not set" for the same reason: an agent
      // that does not speak the protocol has no activity to be missing.
      ...(activity === undefined ? [] : [field('Activity', activity)]),
      field('Workspace', project?.name),
      field('Directory', state?.cwd ?? tab.last_cwd ?? tab.cwd, true),
      field('Agent', state?.agent ?? tab.agent_id),
      field('Branch', state?.git_branch, true),
      field('Ports', ports.length > 0 ? ports.join(', ') : undefined, true),
      field('Running', tab.is_spawned ? 'yes' : 'no, sleeping'),
    ],
  }
}

function field(label: string, value?: string, mono = false): StatusField {
  return { label, value: value && value.length > 0 ? value : UNSET, mono }
}

/**
 * What the agent says it is doing, without repeating the state word the
 * header already shows.
 */
function activityLine(report: AgentReport | undefined): string | undefined {
  const msg = report?.msg?.trim()
  const percent = report?.progress === undefined ? '' : `${report.progress}%`
  return [msg, percent].filter((part) => part).join(' · ') || undefined
}
