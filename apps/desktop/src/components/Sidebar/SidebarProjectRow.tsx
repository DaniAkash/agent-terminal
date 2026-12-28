import { SortableContext, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { useStore } from '@nanostores/react'
import { ChevronRight, Folder } from 'lucide-react'
import { useState } from 'react'
import { InsertionLine } from '@/components/Sidebar/InsertionLine'
import {
  CollapsedSignals,
  MoveHereHint,
  NewTabButton,
  ProjectName,
  ProjectRowMenu,
  projectRowClass,
} from '@/components/Sidebar/SidebarProjectRow.components'
import { SidebarTabItem } from '@/components/Sidebar/SidebarTabItem'
import { projectSignals } from '@/components/Sidebar/sidebar.helpers'
import { tabDndId } from '@/components/Sidebar/sidebar-dnd.helpers'
import { useProjectDnd } from '@/components/Sidebar/sidebar-dnd.hooks'
import { ContextMenu, ContextMenuTrigger } from '@/components/ui/context-menu'
import { ROW_HEIGHT } from '@/constants/layout'
import { FOCUS_RING_INSET } from '@/lib/focus-ring'
import { cn } from '@/lib/utils'
import { devicesInProject } from '@/modules/mobile-activity/mobile-activity.helpers'
import { $metaHeld } from '@/modules/stores/$keyboard'
import { $activeMobileTabs } from '@/modules/stores/$mobileActivity'
import {
  $activeProjectId,
  navigateToProject,
  openNewTabInProject,
} from '@/modules/stores/$navigation'
import {
  $projects,
  renameProject,
  toggleExpanded,
} from '@/modules/stores/$projects'
import { $tabMeta } from '@/modules/stores/$tabMeta'
import type { Project } from '@/screens/workspace/workspace.types'

export function SidebarProjectRow({ project }: { project: Project }) {
  // undefined means the project pre-dates this field → treat as expanded
  const isOpen = project.isExpanded !== false
  const metaHeld = useStore($metaHeld)
  const allProjects = useStore($projects)

  // 1-based position in sidebar order, matching the Cmd+N shortcut. Only
  // projects 1–9 show a badge; beyond that there is no keyboard shortcut.
  const projectNumber = allProjects.findIndex((p) => p.id === project.id) + 1
  const activeProjectId = useStore($activeProjectId)
  const isActive = activeProjectId === project.id
  const allTabMeta = useStore($tabMeta)
  const [renaming, setRenaming] = useState(false)

  const {
    isDropTarget,
    safeAttributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    setDropRef,
    isDragging,
    line,
    dragging,
  } = useProjectDnd(project.id)

  const signals = projectSignals(project, allTabMeta)
  const phones = devicesInProject(useStore($activeMobileTabs), project)
  const showSignals = !isOpen && !renaming && !isDropTarget

  function handleRename(newName: string) {
    setRenaming(false)
    if (newName) renameProject(project.id, newName)
  }

  function handleAddTab() {
    openNewTabInProject(project.id)
  }

  return (
    // Projects do not shift aside while one is dragged: the dragged project
    // folds into a header-high placeholder and the drop point is an insertion
    // line, so the sortable transform is never applied.
    <div ref={setNodeRef} className="relative">
      {line && <InsertionLine edge={line} className="right-1.5 left-1.5" />}
      <div ref={setDropRef}>
        <ContextMenu>
          <ContextMenuTrigger className="block">
            {/*
             * Row layout: [main button flex-1] [add-tab button?]
             *
             * The "+" new-terminal button is a sibling of the main button, not
             * nested inside it. Nesting buttons is invalid HTML and causes the
             * add-tab action to fire on right-click / middle-click (pointerdown).
             * As a sibling it is keyboard-accessible and only fires on click.
             */}
            <div
              ref={setActivatorNodeRef}
              {...safeAttributes}
              {...listeners}
              className={cn(
                projectRowClass({ isActive, isOpen, isDropTarget }),
                // The slot the project was lifted from keeps its place, empty.
                isDragging &&
                  'border-border border border-dashed bg-transparent *:invisible hover:bg-transparent active:bg-transparent',
              )}
            >
              {/* Chevron: controls expand/collapse only; separate from the
                main content button to avoid nested-button invalid HTML */}
              <button
                type="button"
                aria-label={isOpen ? 'Collapse project' : 'Expand project'}
                aria-expanded={isOpen}
                className={cn(
                  'flex h-full w-6 shrink-0 items-center justify-center rounded-sm',
                  FOCUS_RING_INSET,
                )}
                onClick={(e) => {
                  e.stopPropagation()
                  if (!renaming) toggleExpanded(project.id)
                }}
              >
                <span
                  className={cn(
                    'flex h-5 w-5 items-center justify-center rounded-xs transition-transform duration-(--dur-base) ease-(--ease-standard)',
                    isOpen && 'rotate-90',
                  )}
                >
                  <ChevronRight
                    size={10}
                    className="text-sidebar-fg shrink-0"
                  />
                </span>
              </button>

              <button
                type="button"
                data-project-id={project.id}
                className={cn(
                  'text-label flex h-full min-w-0 flex-1 cursor-grab items-center gap-1.5 rounded-sm pr-1.5 text-left select-none',
                  FOCUS_RING_INSET,
                )}
                onClick={() => {
                  if (renaming) return
                  navigateToProject(project.id)
                }}
                onDoubleClick={() => {
                  if (!renaming) setRenaming(true)
                }}
              >
                {/* Folder icon with Cmd+N badge overlay */}
                <span className="relative flex shrink-0 items-center justify-center">
                  <Folder
                    size={13}
                    className={
                      isActive ? 'text-sidebar-fg-strong' : 'text-sidebar-fg'
                    }
                  />
                  {metaHeld && projectNumber >= 1 && projectNumber <= 9 && (
                    <span className="bg-primary text-primary-foreground text-caption absolute -top-2 -right-2 flex size-4 items-center justify-center rounded-full leading-none font-semibold">
                      {projectNumber}
                    </span>
                  )}
                </span>
                <ProjectName
                  name={project.name}
                  renaming={renaming}
                  dragging={dragging}
                  onSave={handleRename}
                  onCancel={() => setRenaming(false)}
                />
                {showSignals && (
                  <CollapsedSignals signals={signals} phones={phones} />
                )}
                {isDropTarget && <MoveHereHint />}
              </button>

              {isOpen && !renaming && !isDropTarget && (
                <NewTabButton onAdd={handleAddTab} />
              )}
            </div>
          </ContextMenuTrigger>
          <ProjectRowMenu
            project={project}
            isActive={isActive}
            onAddTab={handleAddTab}
            onRename={() => setRenaming(true)}
          />
        </ContextMenu>
      </div>

      <div
        className={cn(
          'overflow-hidden transition-[max-height] duration-(--dur-collapse) ease-[cubic-bezier(.4,.1,.2,1)]',
          // Folded at once on lift, so the placeholder is one header high
          // before the drag measures anything; it opens again on drop.
          isDragging && 'transition-none',
        )}
        style={{
          maxHeight:
            isOpen && !isDragging ? project.tabs.length * ROW_HEIGHT + 8 : 0,
        }}
      >
        <SortableContext
          items={project.tabs.map((t) => tabDndId(project.id, t.id))}
          strategy={verticalListSortingStrategy}
        >
          {project.tabs.map((t) => (
            <SidebarTabItem
              key={t.id}
              tab={t}
              project={project}
              listed={isOpen}
            />
          ))}
        </SortableContext>
      </div>
    </div>
  )
}
