import { cn } from '@/lib/utils'

/**
 * Where a dragged row would land: a line on one edge of the row it is drawn
 * in, with a ring at its start. Drawn inside that row so the list's collapse
 * clipping never cuts it off at the first or last row. `className` places it
 * horizontally.
 */
export function InsertionLine({
  edge,
  className,
}: {
  edge: 'before' | 'after'
  className: string
}) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'pointer-events-none absolute z-10 h-2',
        edge === 'before' ? 'top-0' : 'bottom-0',
        className,
      )}
    >
      <span className="bg-primary absolute inset-x-0 top-[3px] left-[5px] h-0.5 rounded-xs" />
      <span className="border-primary bg-sidebar absolute top-0 left-0 size-2 rounded-full border-2" />
    </span>
  )
}
