import {
  type AgentChildReport,
  type AgentVisual,
  abbreviatePath,
  childLabel,
  childStatus,
  childVisual,
  previewChildren,
  previewStatus,
  type SessionNode,
} from '@agent-terminal/core-ui'
import { useStore } from '@nanostores/react'
import { TabStatusIcon } from '@/components/TabStatusIcon'
import { formatRelativeTime } from '@/components/TabSwitcher/tab-switcher.helpers'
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
 * is, what the agent says it is doing, why it is waiting if it is, and
 * which subagents it has out.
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
          {cwd !== undefined && (
            <p className="text-fg-3 text-mono-caption truncate font-mono">
              {cwd}
            </p>
          )}
          <p className="text-sidebar-fg text-caption truncate">
            {previewStatus(node.visual, node.report)}
          </p>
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
