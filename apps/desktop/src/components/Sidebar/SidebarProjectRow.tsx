import {
  closestCenter,
  DndContext,
  type DragEndEvent,
  PointerSensor,
  useSensor,
  useSensors,
} from '@dnd-kit/core'
import {
  SortableContext,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { useStore } from '@nanostores/react'
import { ChevronRight, Folder, Plus } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { DangerBadge } from '@/components/DangerBadge'
import { Hint } from '@/components/Hint'
import { RunningDot } from '@/components/RunningDot'
import { SidebarTabItem } from '@/components/Sidebar/SidebarTabItem'
import {
  type ProjectSignals,
  projectSignals,
} from '@/components/Sidebar/sidebar.helpers'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuTrigger,
} from '@/components/ui/context-menu'
import { ROW_HEIGHT } from '@/constants/layout'
import { FOCUS_RING, FOCUS_RING_INSET } from '@/lib/focus-ring'
import { cn } from '@/lib/utils'
import { setProjectResumeEnabled } from '@/modules/resume/store'
import { $metaHeld } from '@/modules/stores/$keyboard'
import {
  $activeProjectId,
  navigateToProject,
  openNewTabInProject,
} from '@/modules/stores/$navigation'
import {
  $projects,
  removeProject,
  renameProject,
  reorderTabs,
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
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: project.id })

  const tabSensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
  )
  const signals = projectSignals(project, allTabMeta)
  const showSignals = !isOpen && !renaming

  function handleTabDragEnd(event: DragEndEvent) {
    const { active, over } = event
    if (!over || active.id === over.id) return
    const oldIdx = project.tabs.findIndex((t) => t.id === active.id)
    const newIdx = project.tabs.findIndex((t) => t.id === over.id)
    reorderTabs(project.id, oldIdx, newIdx)
  }

  function handleRename(newName: string) {
    setRenaming(false)
    if (newName) renameProject(project.id, newName)
  }

  function handleAddTab() {
    openNewTabInProject(project.id)
  }

  return (
    <div
      ref={setNodeRef}
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
        opacity: isDragging ? 0.5 : 1,
      }}
      {...attributes}
      {...listeners}
    >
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
            className={cn(
              'active:bg-pressed mx-1.5 flex h-(--h-row) w-[calc(100%-12px)] items-center rounded-sm',
              isActive ? 'text-sidebar-fg-strong' : 'text-sidebar-fg',
              // The active tab row carries the selection; a collapsed project
              // hides that row, so the project takes the fill instead.
              isActive && !isOpen
                ? 'bg-sidebar-active'
                : 'hover:bg-sidebar-hover',
            )}
          >
            {/* Chevron — controls expand/collapse only; separate from the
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
                <ChevronRight size={10} className="text-sidebar-fg shrink-0" />
              </span>
            </button>

            <button
              type="button"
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
              {renaming ? (
                <InlineEdit
                  value={project.name}
                  onSave={handleRename}
                  onCancel={() => setRenaming(false)}
                  className="bg-surface-0 ring-ring text-label -mx-1 h-5 min-w-0 flex-1 rounded-xs px-1 ring-[1.5px] outline-none"
                />
              ) : (
                <Hint label={project.name} onlyWhenClipped>
                  <span className="min-w-0 flex-1 truncate font-medium">
                    {project.name}
                  </span>
                </Hint>
              )}
              {showSignals && <CollapsedSignals signals={signals} />}
            </button>

            {isOpen && !renaming && (
              <Hint label="New terminal">
                <button
                  type="button"
                  aria-label="New terminal"
                  className={cn(
                    'text-fg-3 hover:bg-hover hover:text-fg-1 active:bg-pressed ml-0.5 flex size-6 shrink-0 items-center justify-center rounded-sm',
                    FOCUS_RING,
                  )}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation()
                    handleAddTab()
                  }}
                >
                  <Plus size={14} aria-hidden="true" />
                </button>
              </Hint>
            )}
          </div>
        </ContextMenuTrigger>
        <ContextMenuContent className="w-44">
          <ContextMenuItem onClick={handleAddTab}>
            New tab
            {/* ⌘T opens a tab in the active project only. */}
            {isActive && <ContextMenuShortcut>⌘T</ContextMenuShortcut>}
          </ContextMenuItem>
          <ContextMenuItem onClick={() => setRenaming(true)}>
            Rename
          </ContextMenuItem>
          <ContextMenuItem
            onClick={() =>
              setProjectResumeEnabled(
                project.id,
                project.resumeEnabled === false,
              )
            }
          >
            {project.resumeEnabled === false
              ? 'Resume programs'
              : "Don't resume programs"}
          </ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem
            variant="destructive"
            onClick={() => removeProject(project.id)}
          >
            Remove project
          </ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>

      <div
        className="overflow-hidden transition-[max-height] duration-(--dur-collapse) ease-[cubic-bezier(.4,.1,.2,1)]"
        style={{ maxHeight: isOpen ? project.tabs.length * ROW_HEIGHT + 8 : 0 }}
      >
        <DndContext
          sensors={tabSensors}
          collisionDetection={closestCenter}
          onDragEnd={handleTabDragEnd}
        >
          <SortableContext
            items={project.tabs.map((t) => t.id)}
            strategy={verticalListSortingStrategy}
          >
            {project.tabs.map((t) => (
              <SidebarTabItem key={t.id} tab={t} project={project} />
            ))}
          </SortableContext>
        </DndContext>
      </div>
    </div>
  )
}

/* ---------------------------------------------------------------------------
 * InlineEdit — borderless input that replaces a label on double-click
 * -------------------------------------------------------------------------*/

function InlineEdit({
  value,
  onSave,
  onCancel,
  className,
}: {
  value: string
  onSave: (v: string) => void
  onCancel: () => void
  className?: string
}) {
  const [draft, setDraft] = useState(value)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    inputRef.current?.focus()
    inputRef.current?.select()
  }, [])

  return (
    <input
      ref={inputRef}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'Enter') {
          const trimmed = draft.trim()
          trimmed ? onSave(trimmed) : onCancel()
        }
        if (e.key === 'Escape') onCancel()
      }}
      onBlur={() => {
        const trimmed = draft.trim()
        trimmed ? onSave(trimmed) : onCancel()
      }}
      onClick={(e) => e.stopPropagation()}
      className={className}
    />
  )
}

/* ---------------------------------------------------------------------------
 * CollapsedSignals: what a collapsed project's hidden tabs are doing, in the
 * approved order of waiting, running, full permissions.
 * -------------------------------------------------------------------------*/

function CollapsedSignals({ signals }: { signals: ProjectSignals }) {
  return (
    <>
      {signals.awaiting && <AwaitingDot />}
      {signals.running && <RunningDot />}
      {signals.danger && <DangerBadge />}
    </>
  )
}

/* ---------------------------------------------------------------------------
 * AwaitingDot: a collapsed project hides a tab that is waiting on the user.
 * It breathes like the agent glyph's own awaiting badge.
 * -------------------------------------------------------------------------*/

function AwaitingDot() {
  return (
    <Hint label="A tab is waiting on you">
      <span
        role="img"
        aria-label="A tab is waiting on you"
        className="bg-status-awaiting size-1.5 shrink-0 animate-[agent-breathe_1.8s_ease-in-out_infinite] rounded-full motion-reduce:animate-none"
      />
    </Hint>
  )
}
