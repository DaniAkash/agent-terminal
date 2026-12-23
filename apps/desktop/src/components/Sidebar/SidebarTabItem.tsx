import { useSortable } from '@dnd-kit/sortable'
import { useStore } from '@nanostores/react'
import { useEffect, useRef, useState } from 'react'
import { DangerBadge } from '@/components/DangerBadge'
import { SessionPreviewCard } from '@/components/Sidebar/SessionPreviewCard'
import { SidebarTabClose } from '@/components/Sidebar/SidebarTabClose'
import {
  type SessionProject,
  sessionNode,
} from '@/components/Sidebar/sidebar.helpers'
import { tabDndId } from '@/components/Sidebar/sidebar-dnd.helpers'
import { TabMoveSubmenu } from '@/components/Sidebar/TabMoveSubmenu'
import { TabChip } from '@/components/TabChip/TabChip'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuTrigger,
} from '@/components/ui/context-menu'
import { PreviewCard } from '@/components/ui/preview-card'
import { FOCUS_RING_INSET } from '@/lib/focus-ring'
import { cn } from '@/lib/utils'
import { setTabResumeEager } from '@/modules/resume/store'
import {
  $activeProjectId,
  $activeTabId,
  navigateToTab,
} from '@/modules/stores/$navigation'
import { renameTab } from '@/modules/stores/$projects'
import { $sidebarDrag } from '@/modules/stores/$sidebarDrag'
import { $tabMeta } from '@/modules/stores/$tabMeta'
import { requestCloseTab } from '@/modules/work/close-tab'
import {
  resolveTabLabel,
  runtimeKeyOf,
} from '@/screens/workspace/workspace.helpers'
import type { Tab } from '@/screens/workspace/workspace.types'

export function SidebarTabItem({
  tab,
  project,
  listed,
}: {
  tab: Tab
  /** Its project is expanded, so the row is on screen and can take a drop. */
  listed: boolean
  /**
   * The whole project, not just its id: the hover card names the
   * workspace a session belongs to, and the session it describes is built
   * by the same function the flat recency list uses.
   */
  project: SessionProject
}) {
  const projectId = project.id
  const activeProjectId = useStore($activeProjectId)
  const activeTabsByProject = useStore($activeTabId)
  const allTabMeta = useStore($tabMeta)
  const isActive =
    activeProjectId === projectId && activeTabsByProject[projectId] === tab.id
  const tabKey = runtimeKeyOf(projectId, tab)
  const tabMeta = allTabMeta[tabKey]
  const [renaming, setRenaming] = useState(false)
  // A held row showed the selected fill, not :active, in the app's webview,
  // so the pressed layer follows the pointer directly.
  const [pressed, setPressed] = useState(false)
  const node = sessionNode({
    project,
    tab,
    meta: tabMeta,
    isCurrent: isActive,
    now: Date.now(),
  })

  const drag = useStore($sidebarDrag)
  const line =
    drag?.kind === 'tab' &&
    drag.target?.kind === 'line' &&
    drag.target.projectId === projectId &&
    drag.target.tabId === tab.id
      ? drag.target.edge
      : null

  // Rows do not shift aside while a tab is dragged: the dragged row leaves a
  // placeholder and the drop point is an insertion line, so the sortable
  // transform is never applied.
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, isDragging } =
    useSortable({
      id: tabDndId(projectId, tab.id),
      data: { type: 'tab', projectId, tabId: tab.id },
      disabled: { droppable: drag?.kind !== 'tab' || !listed },
    })

  // Strip role so Biome doesn't see a static role="button" on a div
  const { role: _role, ...safeAttributes } = attributes

  function handleRename(newLabel: string) {
    setRenaming(false)
    if (newLabel) renameTab(projectId, tab.id, newLabel)
  }

  function handleClose() {
    requestCloseTab(projectId, tab.id)
  }

  // The 16px slot pinning used to take, so every label starts in one column.
  const icon = (
    <span className="flex w-4 shrink-0 items-center justify-center">
      <TabChip tabId={tabKey} density="compact" active={isActive} />
    </span>
  )

  return (
    <ContextMenu>
      <ContextMenuTrigger className="block">
        <PreviewCard
          content={<SessionPreviewCard node={node} />}
          disabled={drag !== null}
          render={<div ref={setNodeRef} className="relative" />}
        >
          {line && <InsertionLine edge={line} />}
          <div
            ref={setActivatorNodeRef}
            data-tab-key={tabKey}
            {...safeAttributes}
            {...listeners}
            onPointerDown={(e) => {
              if (e.button === 0) setPressed(true)
              listeners?.onPointerDown?.(e)
            }}
            onPointerUp={() => setPressed(false)}
            onPointerCancel={() => setPressed(false)}
            onPointerLeave={() => setPressed(false)}
            className={cn(
              'group relative mx-1.5 flex h-(--h-row) w-[calc(100%-12px)] items-center rounded-sm pr-1',
              FOCUS_RING_INSET,
              isActive ? 'text-sidebar-fg-strong' : 'text-sidebar-fg',
              rowFill(pressed, isActive),
              // The slot the row was lifted from keeps its place, empty.
              isDragging &&
                'border-border border border-dashed bg-transparent *:invisible hover:bg-transparent',
            )}
          >
            {isActive && (
              <span className="bg-primary absolute top-1.5 bottom-1.5 left-3.5 w-0.5 rounded-xs" />
            )}

            {renaming ? (
              <div className="flex h-full min-w-0 flex-1 items-center gap-2 pr-1 pl-[20px]">
                {icon}
                <InlineEdit
                  value={tab.label}
                  onSave={handleRename}
                  onCancel={() => setRenaming(false)}
                  className="bg-surface-0 ring-ring text-mono-label -mx-1 h-5 min-w-0 flex-1 rounded-xs px-1 font-mono ring-[1.5px] outline-none"
                />
              </div>
            ) : (
              <>
                <button
                  type="button"
                  className={cn(
                    'flex h-full min-w-0 flex-1 items-center gap-2 rounded-sm pr-1 pl-[20px] text-left',
                    FOCUS_RING_INSET,
                  )}
                  onClick={() => navigateToTab(projectId, tab.id)}
                  onDoubleClick={() => setRenaming(true)}
                >
                  {icon}
                  <span
                    className={cn(
                      'text-mono-label min-w-0 flex-1 truncate font-mono',
                      isActive && 'font-medium',
                    )}
                  >
                    {resolveTabLabel(tab, tabMeta?.cwd)}
                  </span>
                  {node.visual.showDanger && <DangerBadge />}
                </button>
                <SidebarTabClose active={isActive} onClose={handleClose} />
              </>
            )}
          </div>
        </PreviewCard>
      </ContextMenuTrigger>
      <ContextMenuContent className="w-40">
        <ContextMenuItem onClick={() => setRenaming(true)}>
          Rename
        </ContextMenuItem>
        {/* Only where the tab can actually come back. A record is kept for
            any program, including the ones nothing knows how to start again,
            and offering to start one of those early would promise something
            that cannot happen. */}
        {tab.resume?.agentId && (
          <ContextMenuItem
            onClick={() =>
              setTabResumeEager(projectId, tab.id, !tab.resumeEager)
            }
          >
            {tab.resumeEager ? 'Restore when opened' : 'Restore at launch'}
          </ContextMenuItem>
        )}
        <TabMoveSubmenu projectId={projectId} tab={tab} />
        <ContextMenuSeparator />
        <ContextMenuItem variant="destructive" onClick={handleClose}>
          Close tab
          {/* ⌘W closes the active tab, so the hint is only true on its row. */}
          {isActive && <ContextMenuShortcut>⌘W</ContextMenuShortcut>}
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  )
}

/** Pressed wins over hover and selected, so a held selected row reads as held. */
function rowFill(pressed: boolean, selected: boolean): string {
  if (pressed) return 'bg-pressed hover:bg-pressed'
  return selected ? 'bg-sidebar-active' : 'hover:bg-sidebar-hover'
}

/* ---------------------------------------------------------------------------
 * InsertionLine: where a dragged tab would land, on one edge of this row,
 * inset to the label column, with a ring at its start.
 * -------------------------------------------------------------------------*/

function InsertionLine({ edge }: { edge: 'before' | 'after' }) {
  // Drawn inside the row so the list's collapse clipping never cuts it off
  // at the first or last row.
  return (
    <span
      aria-hidden="true"
      className={cn(
        'pointer-events-none absolute right-2 left-[25px] z-10 h-2',
        edge === 'before' ? 'top-0' : 'bottom-0',
      )}
    >
      <span className="bg-primary absolute inset-x-0 top-[3px] left-[5px] h-0.5 rounded-xs" />
      <span className="border-primary bg-sidebar absolute top-0 left-0 size-2 rounded-full border-2" />
    </span>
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
