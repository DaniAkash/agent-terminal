import { orderByRecency, toRecentRows } from '@agent-terminal/core-ui'
import { useStore } from '@nanostores/react'
import { useMemo } from 'react'
import { DangerBadge } from '@/components/DangerBadge'
import { SessionPreviewCard } from '@/components/Sidebar/SessionPreviewCard'
import { SidebarTabClose } from '@/components/Sidebar/SidebarTabClose'
import { TabChip } from '@/components/TabChip/TabChip'
import { PreviewCard } from '@/components/ui/preview-card'
import { FOCUS_RING_INSET } from '@/lib/focus-ring'
import { cn } from '@/lib/utils'
import {
  $activeProjectId,
  $activeTabId,
  navigateToTab,
} from '@/modules/stores/$navigation'
import { $projects } from '@/modules/stores/$projects'
import { $tabMeta } from '@/modules/stores/$tabMeta'
import { $tabRecencyTimes } from '@/modules/stores/$tabRecency'
import { requestCloseTab } from '@/modules/work/close-tab'
import { toSessionNodes } from './sidebar.helpers'

/* ---------------------------------------------------------------------------
 * SidebarRecent — flat recency list across every project.
 *
 * Same data source as the Cmd+P palette (`buildSwitcherRows`). The
 * palette optimizes for filtered search and shows rank / project /
 * cwd / relative time; the sidebar optimizes for at-a-glance recall
 * and shows only the status icon and tab label, with the workspace, the
 * directory and whatever the agent is saying available on hover.
 *
 * Rows never visited during the tracked window are filtered out
 * (`toRecentSidebarRows`), so this view stays useful when the project
 * tree is noisy across ten-plus projects.
 * -------------------------------------------------------------------------*/

export function SidebarRecent() {
  const projects = useStore($projects)
  const recencyTimes = useStore($tabRecencyTimes)
  const tabMeta = useStore($tabMeta)
  const activeProjectId = useStore($activeProjectId)
  const activeTabIds = useStore($activeTabId)

  const rows = useMemo(
    () =>
      toRecentRows(
        orderByRecency(
          toSessionNodes({
            projects,
            tabMeta,
            recencyTimes,
            activeProjectId,
            activeTabIds,
            now: Date.now(),
          }),
        ),
      ),
    [projects, recencyTimes, tabMeta, activeProjectId, activeTabIds],
  )

  if (rows.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center gap-1 px-4 py-8 text-center">
        <p className="text-sidebar-fg text-label opacity-60">
          No recent tabs yet.
        </p>
        <p className="text-sidebar-fg text-caption opacity-40">
          Switch between tabs to build up recency.
        </p>
      </div>
    )
  }

  return (
    <>
      {rows.map((row) => (
        <PreviewCard
          key={row.key}
          content={<SessionPreviewCard node={row} />}
          render={
            <div
              className={cn(
                'group active:bg-pressed relative mx-1.5 flex h-(--h-row) w-[calc(100%-12px)] items-center rounded-sm pr-1',
                row.isCurrent
                  ? 'bg-sidebar-active text-sidebar-fg-strong'
                  : 'text-sidebar-fg hover:bg-sidebar-hover',
              )}
            />
          }
        >
          {row.isCurrent && (
            <span className="bg-primary absolute top-1.5 bottom-1.5 left-1 w-0.5 rounded-xs" />
          )}
          <button
            type="button"
            onClick={() => {
              if (!row.isCurrent) navigateToTab(row.projectId, row.tabId)
            }}
            className={cn(
              'flex h-full min-w-0 flex-1 items-center gap-2 rounded-sm pr-1 pl-2.5 text-left',
              FOCUS_RING_INSET,
            )}
          >
            <span className="flex w-4 shrink-0 items-center justify-center">
              <TabChip
                tabId={row.key}
                density="compact"
                active={row.isCurrent}
              />
            </span>
            <span
              className={cn(
                'text-mono-label min-w-0 flex-1 truncate font-mono',
                row.isCurrent && 'font-medium',
              )}
            >
              {row.label}
            </span>
            {row.visual.showDanger && <DangerBadge />}
          </button>
          <SidebarTabClose
            active={row.isCurrent}
            onClose={() => requestCloseTab(row.projectId, row.tabId)}
          />
        </PreviewCard>
      ))}
    </>
  )
}
