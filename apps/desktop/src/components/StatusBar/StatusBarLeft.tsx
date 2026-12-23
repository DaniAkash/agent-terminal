import { useStore } from '@nanostores/react'
import type React from 'react'
import { AgentUsageButton } from '@/components/AgentUsage/AgentUsageButton'
import { CompanionButton } from '@/components/Companion/CompanionButton'
import { RunningDot } from '@/components/RunningDot'
import { StatusBarDivider } from '@/components/StatusBar/StatusBarDivider'
import { ThemeToggle } from '@/components/ThemeToggle/ThemeToggle'
import { $projects } from '@/modules/stores/$projects'
import { $tabMeta, type TabMeta } from '@/modules/stores/$tabMeta'
import { runtimeKeyOf } from '@/screens/workspace/workspace.helpers'
import type { Project } from '@/screens/workspace/workspace.types'

/* ---------------------------------------------------------------------------
 * StatusBarLeft: the controls (theme, companion, usage), then a divider and
 * the workspace counts (agents and shell tasks running, tabs that failed).
 * A count only appears when it is above zero, and the divider with it.
 * -------------------------------------------------------------------------*/

type WorkspaceCounts = {
  agentsRunning: number
  tasksRunning: number
  tasksFailed: number
}

function computeWorkspaceCounts(
  projects: Project[],
  allTabMeta: Record<string, TabMeta>,
): WorkspaceCounts {
  const metas = projects
    .flatMap((p) => p.tabs.map((t) => allTabMeta[runtimeKeyOf(p.id, t)]))
    .filter((m): m is TabMeta => m !== undefined)

  return {
    agentsRunning: metas.filter(
      (m) => m.type === 'agent' && m.status === 'running',
    ).length,
    tasksRunning: metas.filter(
      (m) => m.type === 'shell' && m.status === 'running' && !m.nestedShellIdle,
    ).length,
    tasksFailed: metas.filter((m) => m.status === 'error').length,
  }
}

export function StatusBarLeft() {
  const projects = useStore($projects)
  const allTabMeta = useStore($tabMeta)

  const { agentsRunning, tasksRunning, tasksFailed } = computeWorkspaceCounts(
    projects,
    allTabMeta,
  )

  const items: React.ReactNode[] = []

  if (agentsRunning > 0) {
    items.push(
      <span key="agents" className="flex shrink-0 items-center gap-1.5">
        <RunningDot />
        {agentsRunning} active {agentsRunning === 1 ? 'agent' : 'agents'}
      </span>,
    )
  }

  if (tasksRunning > 0) {
    items.push(
      <span key="tasks" className="flex shrink-0 items-center gap-1.5">
        <RunningDot />
        {tasksRunning} active {tasksRunning === 1 ? 'task' : 'tasks'}
      </span>,
    )
  }

  if (tasksFailed > 0) {
    items.push(
      <span key="failed" className="text-status-error-text shrink-0">
        {tasksFailed} failed {tasksFailed === 1 ? 'task' : 'tasks'}
      </span>,
    )
  }

  return (
    <>
      <div className="flex shrink-0 items-center">
        <ThemeToggle />
        <CompanionButton />
        <AgentUsageButton />
      </div>
      {items.length > 0 && (
        <>
          <StatusBarDivider />
          <div className="flex shrink-0 items-center gap-2 px-2">{items}</div>
        </>
      )}
    </>
  )
}
