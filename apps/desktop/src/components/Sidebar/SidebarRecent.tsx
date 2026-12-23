import { orderByRecency, toRecentRows } from '@agent-terminal/core-ui'
import { useStore } from '@nanostores/react'
import { useMemo } from 'react'
import { SessionPreviewCard } from '@/components/Sidebar/SessionPreviewCard'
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
import { toSessionNodes } from './sidebar.helpers'

/* ---------------------------------------------------------------------------
 * SidebarRecent — flat recency list across every project.
 *
 * Same data source as the Cmd+P palette (`buildSwitcherRows`). The
 * palette optimizes for filtered search and shows rank / project /
 * cwd / relative time; the sidebar optimizes for at-a-glance recall
 * and shows only the tab label + TabChip, with the workspace, the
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
        <p className="text-sidebar-fg text-[12px] opacity-60">
          No recent tabs yet.
        </p>
        <p className="text-sidebar-fg text-[11px] opacity-40">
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
            <button
              type="button"
              onClick={() => {
                if (!row.isCurrent) navigateToTab(row.projectId, row.tabId)
              }}
              className={cn(
                'active:bg-pressed mx-1.5 flex h-(--h-row) w-[calc(100%-12px)] items-center gap-2 rounded-md px-3 text-left',
                row.isCurrent
                  ? 'bg-sidebar-active text-sidebar-fg-strong'
                  : 'text-sidebar-fg hover:bg-sidebar-hover',
                FOCUS_RING_INSET,
              )}
            />
          }
        >
          <span
            className={cn(
              'flex-1 truncate font-mono',
              row.isCurrent && 'font-medium',
            )}
            style={{ fontSize: 11.5 }}
          >
            {row.label}
          </span>
          <TabChip
            tabId={row.key}
            density="compact"
            showDanger
            active={row.isCurrent}
          />
        </PreviewCard>
      ))}
    </>
  )
}
