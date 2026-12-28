import { useStore } from '@nanostores/react'
import { Plus } from 'lucide-react'
import type { ReactNode } from 'react'
import brandIcon from '@/assets/agent-terminal-icon.svg'
import { Button } from '@/components/ui/button'
import { Kbd } from '@/components/ui/kbd'
import {
  $activeProjectId,
  openNewProject,
  openNewTabInProject,
} from '@/modules/stores/$navigation'
import { $projects } from '@/modules/stores/$projects'
import type { Project } from '@/screens/workspace/workspace.types'

/**
 * What the main area shows when there is no terminal to show: the first run,
 * before any project exists, and a project whose last tab was closed. Both
 * offer the action that fixes it and nothing new.
 */
export function EmptyMain() {
  const projects = useStore($projects)
  const activeProjectId = useStore($activeProjectId)
  if (projects.length === 0) return <FirstRun />
  const project = projects.find((p) => p.id === activeProjectId)
  if (!project || project.tabs.length > 0) return null
  return <EmptyProject project={project} />
}

/* ------------------------------------------------------------------------ */

function FirstRun() {
  return (
    <EmptyFrame>
      <img
        src={brandIcon}
        alt="Agent Terminal"
        draggable={false}
        width={40}
        height={40}
        className="mb-4 size-10"
      />
      <h1 className="text-title text-fg-1">
        Add a project to open your first tab
      </h1>
      <p className="text-body text-fg-2 mt-1">
        A project is a named group of tabs in the sidebar. It starts with one
        shell tab.
      </p>
      <Button className="mt-4" onClick={openNewProject}>
        <Plus aria-hidden="true" />
        New project
      </Button>
      <Shortcuts
        items={[
          ['⌘T', 'New tab'],
          ['⌘P', 'Switch tabs'],
          ['⌘B', 'Show or hide the sidebar'],
        ]}
      />
    </EmptyFrame>
  )
}

function EmptyProject({ project }: { project: Project }) {
  return (
    <EmptyFrame>
      <h1 className="text-title text-fg-1 max-w-full truncate">
        No tabs in {project.name}
      </h1>
      <p className="text-body text-fg-2 mt-1">
        Open a tab to start a shell in this project.
      </p>
      <Button className="mt-4" onClick={() => openNewTabInProject(project.id)}>
        <Plus aria-hidden="true" />
        New tab
      </Button>
      <Shortcuts
        items={[
          ['⌘T', 'New tab'],
          ['⌘P', 'Switch tabs'],
        ]}
      />
    </EmptyFrame>
  )
}

function EmptyFrame({ children }: { children: ReactNode }) {
  return (
    <div className="bg-terminal absolute inset-0 flex items-center justify-center overflow-y-auto p-8">
      <div className="flex w-full max-w-88 flex-col items-start">
        {children}
      </div>
    </div>
  )
}

function Shortcuts({ items }: { items: Array<[string, string]> }) {
  return (
    <dl className="mt-6 grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-2">
      {items.map(([keys, action]) => (
        <div key={keys} className="contents">
          <dt>
            <Kbd>{keys}</Kbd>
          </dt>
          <dd className="text-label text-fg-3">{action}</dd>
        </div>
      ))}
    </dl>
  )
}
