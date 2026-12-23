import { useStore } from '@nanostores/react'
import { Ban, Folder } from 'lucide-react'
import type { ReactNode } from 'react'
import { TabChip } from '@/components/TabChip/TabChip'
import { cn } from '@/lib/utils'
import { $tabMeta } from '@/modules/stores/$tabMeta'
import {
  INVALID_DROP_HINT,
  INVALID_PROJECT_DROP_HINT,
  STILL_STARTING_HINT,
} from '@/modules/tab-move/tab-move.copy'
import {
  resolveTabLabel,
  runtimeKeyOf,
} from '@/screens/workspace/workspace.helpers'
import type { Project, Tab } from '@/screens/workspace/workspace.types'

/**
 * The lifted row that follows the pointer while a sidebar row is dragged.
 * Over anything that cannot take it, it dims, shows a not-allowed badge and
 * says where a drop would work.
 */
function DragGhostFrame({
  refusedHint,
  children,
}: {
  /** Set while a drop here would be refused, to the hint shown under it. */
  refusedHint: string | null
  children: ReactNode
}) {
  const refused = refusedHint !== null
  return (
    <div
      className={cn(
        'relative px-1.5',
        refused ? 'cursor-not-allowed' : 'cursor-grabbing',
      )}
    >
      <div
        className={cn(
          'bg-surface-raised shadow-popover text-fg-1 relative flex h-(--h-row) items-center gap-1.5 rounded-sm px-2',
          refused && 'opacity-50',
        )}
      >
        {children}
        {refused && (
          <span className="bg-surface-raised shadow-popover text-status-error-text absolute -right-2.5 -bottom-3 flex size-4 items-center justify-center rounded-full">
            <Ban size={10} aria-hidden="true" />
          </span>
        )}
      </div>
      {refused && (
        <p className="bg-fg-1 text-surface-0 text-caption absolute top-full left-1.5 mt-1.5 rounded-sm px-2 py-0.5 whitespace-nowrap">
          {refusedHint}
        </p>
      )}
    </div>
  )
}

export function TabDragGhost({
  projectId,
  tab,
  invalid,
  blocked,
}: {
  projectId: string
  tab: Tab
  invalid: boolean
  blocked: boolean
}) {
  const tabKey = runtimeKeyOf(projectId, tab)
  const meta = useStore($tabMeta)[tabKey]
  const refusedHint = blocked
    ? STILL_STARTING_HINT
    : invalid
      ? INVALID_DROP_HINT
      : null

  return (
    <DragGhostFrame refusedHint={refusedHint}>
      <span className="flex w-4 shrink-0 items-center justify-center">
        <TabChip tabId={tabKey} density="compact" />
      </span>
      <span className="text-mono-label min-w-0 flex-1 truncate font-mono">
        {resolveTabLabel(tab, meta?.cwd)}
      </span>
    </DragGhostFrame>
  )
}

export function ProjectDragGhost({
  project,
  invalid,
}: {
  project: Project
  invalid: boolean
}) {
  return (
    <DragGhostFrame refusedHint={invalid ? INVALID_PROJECT_DROP_HINT : null}>
      <span className="flex w-4 shrink-0 items-center justify-center">
        <Folder size={13} aria-hidden="true" className="text-sidebar-fg" />
      </span>
      <span className="text-label min-w-0 flex-1 truncate font-medium">
        {project.name}
      </span>
      <span className="text-fg-3 text-caption shrink-0 tabular-nums">
        {project.tabs.length}
      </span>
    </DragGhostFrame>
  )
}
