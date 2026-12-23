import { $terminalRowHeight } from '@/modules/stores/$terminalRowHeight'

/**
 * Shares the visible terminal's row height, measured from a rendered row so
 * it matches the terminal's own fit. The strip above the terminal sizes
 * itself from it.
 */
export function publishRowHeight(
  container: HTMLElement | null,
  isActive: boolean,
) {
  if (!isActive) return
  const row = container?.querySelector('.term-row')
  const height = row?.getBoundingClientRect().height ?? 0
  if (height > 0) $terminalRowHeight.set(height)
}
