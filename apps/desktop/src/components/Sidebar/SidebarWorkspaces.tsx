import {
  closestCenter,
  DndContext,
  type DragEndEvent,
  KeyboardSensor,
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
import { FOCUS_RING_INSET } from '@/lib/focus-ring'
import { cn } from '@/lib/utils'
import { openNewProject } from '@/modules/stores/$navigation'
import { $projects, reorderProjects } from '@/modules/stores/$projects'
import { SidebarProjectRow } from './SidebarProjectRow'

export function SidebarWorkspaces() {
  const projects = useStore($projects)

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  )

  function handleDragEnd(event: DragEndEvent) {
    const { active, over } = event
    if (!over || active.id === over.id) return
    const oldIndex = projects.findIndex((p) => p.id === active.id)
    const newIndex = projects.findIndex((p) => p.id === over.id)
    reorderProjects(oldIndex, newIndex)
  }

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
          collisionDetection={closestCenter}
          onDragEnd={handleDragEnd}
        >
          <SortableContext
            items={projects.map((p) => p.id)}
            strategy={verticalListSortingStrategy}
          >
            {projects.map((p) => (
              <SidebarProjectRow key={p.id} project={p} />
            ))}
          </SortableContext>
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
    </>
  )
}
