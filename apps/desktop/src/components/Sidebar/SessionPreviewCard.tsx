import {
  type AgentChildReport,
  type AgentVisual,
  abbreviatePath,
  CARD_PROGRAMS,
  childLabel,
  childStatus,
  childVisual,
  glyphLabel,
  type ProgramArt,
  previewChildren,
  previewStatus,
  type SessionNode,
  takeWithOverflow,
} from '@agent-terminal/core-ui'
import { useStore } from '@nanostores/react'
import { ProgramTile } from '@/components/ProgramTile'
import { TabStatusIcon } from '@/components/TabStatusIcon'
import { formatRelativeTime } from '@/components/TabSwitcher/tab-switcher.helpers'
import { usageLine } from '@/modules/agent-usage/helpers'
import { $agentUsage } from '@/modules/agent-usage/store'
import { $homeDir } from '@/modules/stores/$homeDir'

/**
 * Chars of a working directory the card shows.
 *
 * Sized to the card rather than to the path: 340px of the UI font at
 * 11px holds about this much before the line has to wrap, and a wrapped
 * path in a hover card reads as two paths.
 */
const CWD_CHARS = 42

/**
 * What one session is doing, for a surface with more room than a row.
 *
 * The sidebar row is 26px and the project row's collapse animation is
 * computed from that height, so the row cannot grow to hold any of this.
 * The card is where the richer report goes instead: where the session
 * is, what the agent says it is doing, why it is waiting if it is,
 * which subagents it has out, its usage limits, and the programs the tab
 * is running.
 */
export function SessionPreviewCard({ node }: { node: SessionNode }) {
  const home = useStore($homeDir)
  const now = Date.now()
  const cwd = node.cwd ? abbreviatePath(node.cwd, home, CWD_CHARS) : undefined
  const { rows, overflow } = previewChildren(node.visual, node.report)
  // Hoisted so the narrowing survives into the row callback below, which a
  // property access re-checked inside a closure would not.
  const agent = node.visual.kind === 'agent' ? node.visual : null

  return (
    <div className="flex flex-col gap-1.5">
      <p className="text-fg-3 text-caption truncate px-1 font-medium">
        {node.projectName}
      </p>

      <div className="flex items-start gap-2 px-1">
        <span className="mt-[3px] flex shrink-0 items-center">
          <TabStatusIcon
            visual={node.visual}
            program={node.program}
            size={14}
          />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-popover-foreground text-mono-label truncate font-mono font-medium">
            {node.label}
          </p>
          {agent !== null && node.report?.title && (
            <p className="text-popover-foreground text-caption truncate">
              {node.report.title}
            </p>
          )}
          {cwd !== undefined && (
            <p className="text-fg-3 text-mono-caption truncate font-mono">
              {cwd}
            </p>
          )}
          <p className="text-sidebar-fg text-caption truncate">
            {previewStatus(node.visual, node.report)}
          </p>
          {agent !== null && <AgentFacts agent={agent} />}
        </div>
      </div>

      {agent !== null && rows.length > 0 && (
        <div className="border-border flex flex-col gap-1 border-t pt-1.5 pl-6">
          {rows.map((child) => (
            <ChildRow key={child.id} parent={agent} child={child} now={now} />
          ))}
          {overflow > 0 && (
            <p className="text-fg-3 text-caption">+{overflow} more</p>
          )}
        </div>
      )}

      <RunningList others={node.others} report={node.programReport} />
    </div>
  )
}

/** The agent's full-permissions flag and its usage limits, when known. */
function AgentFacts({ agent }: { agent: AgentVisual }) {
  const { snapshot } = useStore($agentUsage)
  const usage = usageLine(snapshot, agent.agentId)
  return (
    <>
      {agent.showDanger && (
        <p className="text-sidebar-fg text-caption truncate">
          <span aria-hidden="true">🤘</span> Started with all permissions
        </p>
      )}
      {usage && (
        <p className="text-sidebar-fg text-caption mt-0.5 flex items-center gap-1.5">
          {usage.percentLeft !== undefined && (
            <span className="bg-border inline-flex h-1 w-11 shrink-0 overflow-hidden rounded-full">
              <span
                className="bg-fg-2 h-full rounded-full"
                style={{ width: `${usage.percentLeft}%` }}
              />
            </span>
          )}
          <span className="truncate">{usage.label}</span>
        </p>
      )}
    </>
  )
}

/** The other programs the tab is running, by name: five, then a count. */
function RunningList({
  others,
  report,
}: {
  others: readonly ProgramArt[] | undefined
  report: SessionNode['programReport']
}) {
  if (!others || others.length === 0) return null
  const { shown, overflow } = takeWithOverflow(others, CARD_PROGRAMS)
  return (
    <div className="border-border flex flex-col gap-1 border-t pt-1.5 pl-6">
      <p className="text-fg-3 text-caption">Running</p>
      {shown.map((art) => (
        <div key={`${art.kind}:${art.id}`} className="flex items-center gap-2">
          <ProgramTile art={art} size={12} />
          <p className="text-popover-foreground text-caption truncate">
            {art.name}
          </p>
          {report?.id === art.id && (
            <p className="text-fg-3 text-caption shrink-0">
              {glyphLabel(report.state)}
            </p>
          )}
        </div>
      ))}
      {overflow > 0 && (
        <p className="text-fg-3 text-caption">+{overflow} more</p>
      )}
    </div>
  )
}

/** One subagent, drawn as a smaller copy of the session above it. */
function ChildRow({
  parent,
  child,
  now,
}: {
  parent: AgentVisual
  child: AgentChildReport
  now: number
}) {
  return (
    <div className="flex items-start gap-2">
      <span className="mt-[2px] flex shrink-0 items-center">
        <TabStatusIcon visual={childVisual(parent, child)} size={11} />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-popover-foreground text-caption truncate">
          {childLabel(child)}
        </p>
        <p className="text-fg-3 text-caption truncate">
          {childStatus(child, formatRelativeTime(now, child.updatedAt))}
        </p>
      </div>
    </div>
  )
}
