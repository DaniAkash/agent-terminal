import { glyphLabel } from '../agent/agent.helpers'
import type {
  AgentBlockedKind,
  AgentChildReport,
  AgentReport,
  AgentVisual,
  TabVisual,
} from '../agent/agent.types'

/**
 * What a waiting agent is waiting for, in words.
 *
 * The badge says "needs you" on its own, which is true but not
 * actionable. These three are the only reasons the protocol can name,
 * and each one says what the next tap is.
 */
const BLOCKED_REASON: Record<AgentBlockedKind, string> = {
  permission: 'needs approval',
  question: 'needs an answer',
  auth: 'needs sign-in',
}

/** How many subagent rows a preview draws before it counts the rest. */
export const PREVIEW_CHILDREN = 5

/**
 * The one line under a session's name: what it is doing, in its own
 * words where it has any.
 *
 * Built from the sticky status line rather than the live record, so a
 * conforming agent dropping `msg` from a later report in the same turn
 * does not blink the line out mid-sentence. The state engine already
 * keeps that distinction; this only reads the result.
 */
export function previewStatus(
  visual: TabVisual,
  report: AgentReport | undefined,
): string {
  const parts = [stateWord(visual, report)]
  const msg = report?.msg?.trim()
  if (msg) parts.push(msg)
  if (report?.progress !== undefined) parts.push(`${report.progress}%`)
  return parts.join(' · ')
}

function stateWord(visual: TabVisual, report: AgentReport | undefined): string {
  const kind = report?.kind
  if (visual.kind === 'agent' && visual.state === 'awaiting' && kind) {
    return BLOCKED_REASON[kind]
  }
  return visual.label
}

/**
 * The subagents worth drawing, newest first, and how many were left out.
 *
 * Only while the session is working or waiting. A finished turn's
 * leftover children describe work that is already over, and the state
 * engine drops active records at the next prompt anyway, so showing them
 * would only ever be showing something stale.
 *
 * Only the records with no visible ancestor, so a nested id is drawn
 * once, under the row that stands for its parent, rather than twice. A
 * record whose ancestor was never reported has none, which is what
 * Codex's `startup/hooks` looks like, and it is drawn at the top level
 * rather than hidden behind a parent that does not exist.
 */
export function previewChildren(
  visual: TabVisual,
  report: AgentReport | undefined,
  max = PREVIEW_CHILDREN,
): { rows: AgentChildReport[]; overflow: number } {
  if (visual.kind !== 'agent') return { rows: [], overflow: 0 }
  if (visual.state !== 'in-progress' && visual.state !== 'awaiting') {
    return { rows: [], overflow: 0 }
  }
  const children = report?.children ?? []
  const ids = new Set(children.map((child) => child.id))
  const top = children.filter((child) => !hasAncestorIn(child.id, ids))
  return { rows: top.slice(0, max), overflow: Math.max(0, top.length - max) }
}

function hasAncestorIn(id: string, ids: ReadonlySet<string>): boolean {
  const parts = id.split('/')
  for (let depth = 1; depth < parts.length; depth++) {
    if (ids.has(parts.slice(0, depth).join('/'))) return true
  }
  return false
}

/**
 * A subagent row's name: the agent's own title for the work, or the id
 * it gave it.
 *
 * The id is a poor name, but it is the only thing a record is guaranteed
 * to carry, and a blank row says less than a random one.
 */
export function childLabel(child: AgentChildReport): string {
  return child.title?.trim() || child.id
}

/** A subagent row's second line, with the age the caller formatted. */
export function childStatus(child: AgentChildReport, age: string): string {
  const parts = [glyphLabel(child.state)]
  const msg = child.msg?.trim()
  if (msg) parts.push(msg)
  if (child.progress !== undefined) parts.push(`${child.progress}%`)
  if (age !== '') parts.push(age)
  return parts.join(' · ')
}

/**
 * A subagent drawn as the session above it.
 *
 * It is the same agent: a record names an app only to say it is a
 * different one, and the spec lets it say nothing at all, so the mark a
 * child wears is its nearest reported ancestor's. The badge is its own,
 * which is the whole reason the row exists.
 */
export function childVisual(
  parent: AgentVisual,
  child: AgentChildReport,
): AgentVisual {
  return {
    kind: 'agent',
    agentId: parent.agentId,
    art: parent.art,
    state: child.state,
    pulses: child.state === 'in-progress',
    dimmed: false,
    showDanger: false,
    label: glyphLabel(child.state),
  }
}
