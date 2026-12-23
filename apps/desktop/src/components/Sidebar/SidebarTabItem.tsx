import { useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { useStore } from '@nanostores/react'
import { Pin } from 'lucide-react'
import type React from 'react'
import { useEffect, useRef, useState } from 'react'
import { SessionPreviewCard } from '@/components/Sidebar/SessionPreviewCard'
import {
  type SessionProject,
  sessionNode,
} from '@/components/Sidebar/sidebar.helpers'
import { TabChip } from '@/components/TabChip/TabChip'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from '@/components/ui/context-menu'
import { PreviewCard } from '@/components/ui/preview-card'
import { cn } from '@/lib/utils'
import { setTabResumeEager } from '@/modules/resume/store'
import {
  $activeProjectId,
  $activeTabId,
  navigateToTab,
} from '@/modules/stores/$navigation'
import { renameTab, toggleTabPin } from '@/modules/stores/$projects'
import { $tabMeta } from '@/modules/stores/$tabMeta'
import { requestCloseTab } from '@/modules/work/close-tab'
import {
  makeTabKey,
  resolveTabLabel,
} from '@/screens/workspace/workspace.helpers'
import type { Tab } from '@/screens/workspace/workspace.types'

export function SidebarTabItem({
  tab,
  project,
}: {
  tab: Tab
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
  const tabKey = makeTabKey(projectId, tab.id)
  const tabMeta = allTabMeta[tabKey]
  const [renaming, setRenaming] = useState(false)
  const node = sessionNode({
    project,
    tab,
    meta: tabMeta,
    isCurrent: isActive,
    now: Date.now(),
  })

  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: tab.id })

  // Strip role so Biome doesn't see a static role="button" on a div
  const { role: _role, ...safeAttributes } = attributes

  function handleRename(newLabel: string) {
    setRenaming(false)
    if (newLabel) renameTab(projectId, tab.id, newLabel)
  }

  function handleClose() {
    requestCloseTab(projectId, tab.id)
  }

  return (
    <ContextMenu>
      <ContextMenuTrigger className="block">
        <PreviewCard
          content={<SessionPreviewCard node={node} />}
          render={
            <div
              ref={setNodeRef}
              style={{
                transform: CSS.Transform.toString(transform),
                transition,
                opacity: isDragging ? 0.5 : 1,
              }}
              {...safeAttributes}
              {...listeners}
            />
          }
        >
          <button
            type="button"
            className={cn(
              'relative mx-1.5 flex h-(--h-row) w-[calc(100%-12px)] items-center gap-2 rounded-md pr-2 pl-[20px] text-left',
              isActive
                ? 'bg-sidebar-active text-sidebar-fg-strong'
                : 'text-sidebar-fg hover:bg-sidebar-hover',
            )}
            onClick={() => navigateToTab(projectId, tab.id)}
            onDoubleClick={() => {
              if (!renaming) setRenaming(true)
            }}
          >
            {isActive && (
              <span className="bg-primary absolute top-1.5 bottom-1.5 left-3.5 w-0.5 rounded-sm" />
            )}

            {/*
             * Left pin slot — fixed width so label text stays aligned across
             * all rows regardless of pinned state. Only shows the icon when
             * pinned; stays invisible otherwise. Hidden during inline rename
             * so the input gets the full width.
             */}
            {!renaming && (
              <span className="flex w-4 shrink-0 items-center justify-center">
                {tab.pinned && (
                  <span
                    title="Unpin tab"
                    className="opacity-50 hover:opacity-100"
                    onPointerDown={(e) => {
                      e.stopPropagation()
                      e.preventDefault()
                      toggleTabPin(projectId, tab.id)
                    }}
                  >
                    <Pin size={9} />
                  </span>
                )}
              </span>
            )}

            {/* Label / rename input */}
            {renaming ? (
              <InlineEdit
                value={tab.label}
                onSave={handleRename}
                onCancel={() => setRenaming(false)}
                className="flex-1 bg-transparent font-mono outline-none"
                style={{ fontSize: 11.5 }}
              />
            ) : (
              <span
                className={cn(
                  'flex-1 truncate font-mono',
                  isActive && 'font-medium',
                )}
                style={{ fontSize: 11.5 }}
              >
                {resolveTabLabel(tab, tabMeta?.cwd)}
              </span>
            )}

            {/*
             * Right-side indicators, delegated to TabChip. The sidebar
             * opts in to the DangerBadge (this is the trust surface);
             * other surfaces omit it by default.
             *
             * Recency information (which tabs the user was just in) is
             * now exclusively a Cmd+P concern. Earlier we surfaced 1..10
             * rank digits here for ambient awareness; daily-use feedback
             * found them distracting more than helpful. The header pill
             * advertises the Cmd+P chord; the palette does the recall.
             */}
            {!renaming && (
              <TabChip
                tabId={tabKey}
                density="compact"
                showDanger
                active={isActive}
              />
            )}
          </button>
        </PreviewCard>
      </ContextMenuTrigger>
      <ContextMenuContent className="w-40 text-[12px]">
        <ContextMenuItem onClick={() => setRenaming(true)}>
          Rename
        </ContextMenuItem>
        <ContextMenuItem onClick={() => toggleTabPin(projectId, tab.id)}>
          {tab.pinned ? 'Unpin tab' : 'Pin tab'}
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
        {!tab.pinned && (
          <ContextMenuItem onClick={handleClose} className="text-destructive">
            Close tab
          </ContextMenuItem>
        )}
      </ContextMenuContent>
    </ContextMenu>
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
  style,
}: {
  value: string
  onSave: (v: string) => void
  onCancel: () => void
  className?: string
  style?: React.CSSProperties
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
      style={style}
    />
  )
}
