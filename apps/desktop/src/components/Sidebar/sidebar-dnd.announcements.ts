import type { Announcements } from '@dnd-kit/core'

/**
 * Tab and project drags both speak through the sidebar's own live region,
 * where the text can name the landing place, so dnd-kit's region stays quiet
 * instead of reading its default "Picked up draggable item" lines.
 */
export const SILENT_ANNOUNCEMENTS: Announcements = {
  onDragStart: () => undefined,
  onDragOver: () => undefined,
  onDragEnd: () => undefined,
  onDragCancel: () => undefined,
}
