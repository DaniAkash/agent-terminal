import {
  DndContext,
  type DragEndEvent,
  type DragMoveEvent,
  DragOverlay,
  type DragStartEvent,
  KeyboardSensor,
  MeasuringStrategy,
  PointerSensor,
  useSensor,
  useSensors,
} from '@dnd-kit/core'
import {
  SortableContext,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable'
import { useStore } from '@nanostores/react'
import { Plus } from 'lucide-react'
import { useRef } from 'react'
import { createPortal } from 'react-dom'
import { PROJECT_ANNOUNCEMENTS } from '@/components/Sidebar/sidebar-dnd.announcements'
import {
  dragItemOf,
  focusMovedTab,
  ghostBelowTarget,
  overOf,
  projectDndId,
  sidebarCollisions,
} from '@/components/Sidebar/sidebar-dnd.helpers'
import { TabDragGhost } from '@/components/Sidebar/TabDragGhost'
import { TabMoveAnnouncer } from '@/components/Sidebar/TabMoveAnnouncer'
import { FOCUS_RING_INSET } from '@/lib/focus-ring'
import { cn } from '@/lib/utils'
import { openNewProject } from '@/modules/stores/$navigation'
import { $openingTabs } from '@/modules/stores/$openingTabs'
import {
  $projects,
  reorderProjects,
  toggleExpanded,
} from '@/modules/stores/$projects'
import { $sidebarDrag, type SidebarDrag } from '@/modules/stores/$sidebarDrag'
import { $tabMeta } from '@/modules/stores/$tabMeta'
import { announce } from '@/modules/stores/$tabMoveAnnouncement'
import {
  type DragItem,
  type DropTarget,
  dropTargetFor,
  edgeOf,
  landingFor,
} from '@/modules/tab-move/drop-target.helpers'
import {
  moveTabAndAnnounce,
  tabLabelOf,
  targetAnnouncement,
} from '@/modules/tab-move/move-announce'
import {
  DRAG_INSTRUCTIONS,
  notMovedCopy,
  pickedUpCopy,
  STILL_STARTING_HINT,
} from '@/modules/tab-move/tab-move.copy'
import { runtimeKeyFor } from '@/screens/workspace/workspace.helpers'
import { SidebarProjectRow } from './SidebarProjectRow'

/** How long a tab hovers over a collapsed project before it opens. */
const SPRING_OPEN_MS = 600

const SETTLE_BACK = {
  duration: 180,
  easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)',
}

export function SidebarWorkspaces() {
  const projects = useStore($projects)
  const drag = useStore($sidebarDrag)
  // The spring-open timer belongs to the drag, which lives in handlers, not
  // in render, so a ref holds it between pointer moves.
  const spring = useRef<{ projectId: string; timer: number } | null>(null)

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  )

  function stopSpring() {
    if (spring.current) window.clearTimeout(spring.current.timer)
    spring.current = null
  }

  function springOpen(over: DragItem | null) {
    const projectId = over?.type === 'into' ? over.projectId : null
    if (spring.current?.projectId === projectId) return
    stopSpring()
    const collapsed = (id: string) =>
      $projects.get().find((p) => p.id === id)?.isExpanded === false
    if (!projectId || !collapsed(projectId)) return
    spring.current = {
      projectId,
      timer: window.setTimeout(() => {
        spring.current = null
        if (collapsed(projectId)) toggleExpanded(projectId)
      }, SPRING_OPEN_MS),
    }
  }

  function handleDragStart({ active }: DragStartEvent) {
    const item = dragItemOf(active.data)
    if (item?.type === 'project') {
      $sidebarDrag.set({ kind: 'project', projectId: item.projectId })
    }
    if (item?.type === 'tab') {
      const key = runtimeKeyFor($projects.get(), item.projectId, item.tabId)
      const blocked = $openingTabs.get().has(key)
      $sidebarDrag.set({
        kind: 'tab',
        projectId: item.projectId,
        tabId: item.tabId,
        blocked,
        target: { kind: 'stay' },
      })
      announce(blocked ? STILL_STARTING_HINT : pickedUpCopy(labelOf(item)))
    }
  }

  function handleDragMove(event: DragMoveEvent) {
    const current = $sidebarDrag.get()
    if (current?.kind !== 'tab') return
    const over = overOf(event.collisions)
    const overItem = over?.item ?? null
    const y = dragY(event)
    const edge =
      y !== null && over
        ? edgeOf(y, over.rect.top + over.rect.height / 2)
        : 'at'
    const target = current.blocked
      ? null
      : dropTargetFor($projects.get(), current, overItem, edge)
    if (!sameTarget(current.target, target)) {
      $sidebarDrag.set({ ...current, target })
      if (!current.blocked) {
        const projects = $projects.get()
        announce(
          targetAnnouncement(projects, current, target, labelOf(current)),
        )
      }
    }
    springOpen(overItem)
  }

  function handleDragEnd({ active, over, activatorEvent }: DragEndEvent) {
    stopSpring()
    const finished = $sidebarDrag.get()
    $sidebarDrag.set(null)
    if (finished?.kind === 'project') finishProjectDrag(finished, active, over)
    if (finished?.kind === 'tab') {
      finishTabDrag(finished, activatorEvent instanceof KeyboardEvent)
    }
  }

  function handleDragCancel() {
    stopSpring()
    const cancelled = $sidebarDrag.get()
    $sidebarDrag.set(null)
    if (cancelled?.kind === 'tab') announce(notMovedCopy(labelOf(cancelled)))
  }

  const draggedTab =
    drag?.kind === 'tab'
      ? projects
          .find((p) => p.id === drag.projectId)
          ?.tabs.find((t) => t.id === drag.tabId)
      : undefined
  const reducedMotion =
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  // A row that is not moving slides back to its slot; one that moved is
  // already drawn in its new place.
  const settlesBack =
    drag?.kind === 'tab' && (!drag.target || drag.target.kind === 'stay')

  return (
    <>
      {projects.length === 0 ? (
        <div className="flex flex-col gap-0.5 px-4.5 pt-3 pb-1">
          <p className="text-fg-2 text-label">No projects yet</p>
          <p className="text-fg-3 text-caption">
            Add a project to open your first tab.
          </p>
        </div>
      ) : (
        <DndContext
          sensors={sensors}
          collisionDetection={sidebarCollisions}
          accessibility={{
            announcements: PROJECT_ANNOUNCEMENTS,
            screenReaderInstructions: { draggable: DRAG_INSTRUCTIONS },
          }}
          measuring={{ droppable: { strategy: MeasuringStrategy.Always } }}
          onDragStart={handleDragStart}
          onDragMove={handleDragMove}
          onDragEnd={handleDragEnd}
          onDragCancel={handleDragCancel}
        >
          <SortableContext
            items={projects.map((p) => projectDndId(p.id))}
            strategy={verticalListSortingStrategy}
          >
            {projects.map((p) => (
              <SidebarProjectRow key={p.id} project={p} />
            ))}
          </SortableContext>
          {createPortal(
            <DragOverlay
              modifiers={[ghostBelowTarget]}
              dropAnimation={settlesBack && !reducedMotion ? SETTLE_BACK : null}
            >
              {drag?.kind === 'tab' && draggedTab ? (
                <TabDragGhost
                  projectId={drag.projectId}
                  tab={draggedTab}
                  invalid={!drag.target}
                  blocked={drag.blocked}
                />
              ) : null}
            </DragOverlay>,
            document.body,
          )}
        </DndContext>
      )}

      <button
        type="button"
        onClick={openNewProject}
        className={cn(
          'text-fg-2 hover:bg-sidebar-hover hover:text-fg-1 active:bg-pressed text-label mx-1.5 mt-1 flex h-(--h-row) w-[calc(100%-12px)] items-center gap-1.5 rounded-sm px-3',
          FOCUS_RING_INSET,
        )}
      >
        <Plus size={12} aria-hidden="true" className="shrink-0" />
        <span>New project</span>
      </button>
      <TabMoveAnnouncer />
    </>
  )
}

type ProjectDrag = Extract<SidebarDrag, { kind: 'project' }>
type TabDrag = Extract<SidebarDrag, { kind: 'tab' }>

function finishProjectDrag(
  finished: ProjectDrag,
  active: DragEndEvent['active'],
  over: DragEndEvent['over'],
) {
  const overItem = over ? dragItemOf(over.data) : null
  if (overItem?.type !== 'project' || active.id === over?.id) return
  const all = $projects.get()
  reorderProjects(
    all.findIndex((p) => p.id === finished.projectId),
    all.findIndex((p) => p.id === overItem.projectId),
  )
}

function finishTabDrag(finished: TabDrag, byKeyboard: boolean) {
  const landing = landingFor($projects.get(), finished, finished.target)
  const key = landing
    ? moveTabAndAnnounce(finished, landing.toProjectId, landing.toIndex)
    : null
  if (!key) {
    announce(notMovedCopy(labelOf(finished)))
    return
  }
  if (byKeyboard) focusMovedTab(key)
}

function labelOf(tab: { projectId: string; tabId: string }): string {
  return tabLabelOf($projects.get(), $tabMeta.get(), tab)
}

/**
 * Where the drag is, vertically: the pointer for a pointer drag, which is
 * what the user is aiming with, and the middle of the lifted row for a
 * keyboard drag, which lines up with the row it moved onto.
 */
function dragY({
  activatorEvent,
  delta,
  active,
}: DragMoveEvent): number | null {
  if (activatorEvent && 'clientY' in activatorEvent) {
    return (activatorEvent as PointerEvent).clientY + delta.y
  }
  const moved = active.rect.current.translated
  return moved ? moved.top + moved.height / 2 : null
}

function sameTarget(a: DropTarget | null, b: DropTarget | null): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}
