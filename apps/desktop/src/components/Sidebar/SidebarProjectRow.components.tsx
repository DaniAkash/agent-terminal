import { Plus } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { DangerBadge } from '@/components/DangerBadge'
import { Hint } from '@/components/Hint'
import { MobileSessionIndicator } from '@/components/MobileSessionIndicator'
import { RunningDot } from '@/components/RunningDot'
import type { ProjectSignals } from '@/components/Sidebar/sidebar.helpers'
import {
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
} from '@/components/ui/context-menu'
import { FOCUS_RING, FOCUS_RING_INSET } from '@/lib/focus-ring'
import { cn } from '@/lib/utils'
import type { MobileSubscriberInfo } from '@/modules/mobile-activity/mobile-activity.types'
import { setProjectResumeEnabled } from '@/modules/resume/store'
import { removeProject } from '@/modules/stores/$projects'
import { MOVE_HERE } from '@/modules/tab-move/tab-move.copy'
import type { Project } from '@/screens/workspace/workspace.types'

/** The project row's own surface, which is also how it shows a tab drop. */
export function projectRowClass({
  isActive,
  isOpen,
  isDropTarget,
}: {
  isActive: boolean
  isOpen: boolean
  isDropTarget: boolean
}): string {
  return cn(
    'active:bg-pressed mx-1.5 flex h-(--h-row) w-[calc(100%-12px)] items-center rounded-sm',
    FOCUS_RING_INSET,
    isActive ? 'text-sidebar-fg-strong' : 'text-sidebar-fg',
    // The active tab row carries the selection; a collapsed project hides
    // that row, so the project takes the fill instead.
    isActive && !isOpen ? 'bg-sidebar-active' : 'hover:bg-sidebar-hover',
    isDropTarget &&
      'bg-primary-soft text-fg-1 ring-primary hover:bg-primary-soft ring-1 ring-inset',
  )
}

/* ---------------------------------------------------------------------------
 * ProjectRowMenu: the project row's context menu.
 * -------------------------------------------------------------------------*/

export function ProjectRowMenu({
  project,
  isActive,
  onAddTab,
  onRename,
}: {
  project: Project
  isActive: boolean
  onAddTab: () => void
  onRename: () => void
}) {
  return (
    <ContextMenuContent className="w-44">
      <ContextMenuItem onClick={onAddTab}>
        New tab
        {/* ⌘T opens a tab in the active project only. */}
        {isActive && <ContextMenuShortcut>⌘T</ContextMenuShortcut>}
      </ContextMenuItem>
      <ContextMenuItem onClick={onRename}>Rename</ContextMenuItem>
      <ContextMenuItem
        onClick={() =>
          setProjectResumeEnabled(project.id, project.resumeEnabled === false)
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
  )
}

/* ---------------------------------------------------------------------------
 * MoveHereHint and NewTabButton: the trailing end of the project row, which
 * names the drop while a tab is over the row and offers a new tab otherwise.
 * -------------------------------------------------------------------------*/

export function MoveHereHint() {
  return (
    <span className="text-primary text-caption shrink-0 font-medium">
      {MOVE_HERE}
    </span>
  )
}

export function NewTabButton({ onAdd }: { onAdd: () => void }) {
  return (
    <Hint label="New tab">
      <button
        type="button"
        aria-label="New tab"
        className={cn(
          'text-fg-3 hover:bg-hover hover:text-fg-1 active:bg-pressed ml-0.5 flex size-6 shrink-0 items-center justify-center rounded-sm',
          FOCUS_RING,
        )}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation()
          onAdd()
        }}
      >
        <Plus size={14} aria-hidden="true" />
      </button>
    </Hint>
  )
}

/* ---------------------------------------------------------------------------
 * InlineEdit: borderless input that replaces a label on double-click
 * -------------------------------------------------------------------------*/

export function InlineEdit({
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
 * ProjectName: the project row's label, a field while renaming. Its
 * full-name hint stays shut while anything in the sidebar is dragged.
 * -------------------------------------------------------------------------*/

export function ProjectName({
  name,
  renaming,
  dragging,
  onSave,
  onCancel,
}: {
  name: string
  renaming: boolean
  dragging: boolean
  onSave: (name: string) => void
  onCancel: () => void
}) {
  if (renaming) {
    return (
      <InlineEdit
        value={name}
        onSave={onSave}
        onCancel={onCancel}
        className="bg-surface-0 ring-ring text-label -mx-1 h-5 min-w-0 flex-1 rounded-xs px-1 ring-[1.5px] outline-none"
      />
    )
  }
  const label = (
    <span className="min-w-0 flex-1 truncate font-medium">{name}</span>
  )
  return dragging ? (
    label
  ) : (
    <Hint label={name} onlyWhenClipped>
      {label}
    </Hint>
  )
}

/* ---------------------------------------------------------------------------
 * CollapsedSignals: what a collapsed project's hidden tabs are doing, in the
 * approved order of waiting, running, full permissions.
 * -------------------------------------------------------------------------*/

export function CollapsedSignals({
  signals,
  phones,
}: {
  signals: ProjectSignals
  phones: MobileSubscriberInfo[]
}) {
  return (
    <>
      {signals.awaiting && <AwaitingDot />}
      {signals.running && <RunningDot />}
      {signals.danger && <DangerBadge />}
      <MobileSessionIndicator devices={phones} />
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
