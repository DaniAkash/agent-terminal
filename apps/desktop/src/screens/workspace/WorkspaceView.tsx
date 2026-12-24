import { useStore } from '@nanostores/react'
import { useState } from 'react'
import { TerminalPane } from '@/components/TerminalPane/TerminalPane'
import { $activeProjectId, $activeTabId } from '@/modules/stores/$navigation'
import { $projects } from '@/modules/stores/$projects'
import { runtimeKeyOf } from '@/screens/workspace/workspace.helpers'
import type { Project, Tab } from '@/screens/workspace/workspace.types'

/**
 * Every terminal pane, across all projects, in one container.
 *
 * Panes are keyed by runtime key and drawn in the order they were first
 * shown, not in sidebar order, so moving a tab to another project or
 * reordering it never remounts its pane or moves its DOM node: the
 * terminal keeps its scrollback and the program in it never notices.
 */
export function WorkspaceView() {
  const projects = useStore($projects)
  const activeTabsByProject = useStore($activeTabId)
  const activeProjectId = useStore($activeProjectId)

  const byKey = new Map<string, { project: Project; tab: Tab }>()
  for (const project of projects) {
    for (const tab of project.tabs) {
      byKey.set(runtimeKeyOf(project.id, tab), { project, tab })
    }
  }
  const activeTab = projects
    .find((p) => p.id === activeProjectId)
    ?.tabs.find((t) => t.id === activeTabsByProject[activeProjectId])
  const activeKey = activeTab ? runtimeKeyOf(activeProjectId, activeTab) : ''

  // Lazy mount: a pane is created the first time its tab is shown and then
  // stays (CSS show/hide, never unmount). Recorded during render rather than
  // in an effect so the pane mounts in the same pass that selects it.
  const [mounted, setMounted] = useState<string[]>([])
  if (activeKey && !mounted.includes(activeKey)) {
    setMounted([...mounted, activeKey])
  }

  return (
    <div className="bg-terminal absolute inset-0">
      {mounted.map((key) => {
        const found = byKey.get(key)
        if (!found) return null
        const { project, tab } = found
        const isActive = key === activeKey
        return (
          <div
            key={key}
            className="absolute inset-0"
            // CSS show/hide: terminal instance stays mounted, preserving
            // ghostty-web canvas state, pty process, and scrollback history.
            style={{ display: isActive ? 'block' : 'none' }}
          >
            <TerminalPane
              tabKey={key}
              projectId={project.id}
              tabId={tab.id}
              cwd={tab.lastCwd}
              projectPath={project.path}
              isActive={isActive}
            />
          </div>
        )
      })}
    </div>
  )
}
