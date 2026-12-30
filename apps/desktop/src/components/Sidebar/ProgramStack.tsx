import {
  type ProgramArt,
  ROW_PROGRAMS,
  takeWithOverflow,
} from '@agent-terminal/core-ui'
import { ProgramTile } from '@/components/ProgramTile'

/**
 * A tab's other programs, shown on its row while the row is hovered or
 * focused from the keyboard: up to three icons, then a count. It sits
 * before the full-permissions badge so that badge never moves. Hidden from
 * assistive tech, which reads the same list from the row's description.
 */
export function ProgramStack({
  others,
}: {
  others: readonly ProgramArt[] | undefined
}) {
  if (!others || others.length === 0) return null
  const { shown, overflow } = takeWithOverflow(others, ROW_PROGRAMS)
  return (
    <span
      aria-hidden="true"
      className="hidden shrink-0 items-center gap-1 group-hover:inline-flex in-focus-visible:inline-flex"
    >
      <span className="inline-flex items-center -space-x-1">
        {shown.map((art) => (
          <span
            key={`${art.kind}:${art.id}`}
            className="ring-sidebar inline-flex rounded-[3px] ring-1"
          >
            <ProgramTile art={art} size={14} />
          </span>
        ))}
      </span>
      {overflow > 0 && (
        <span className="text-caption text-fg-3 tabular-nums">+{overflow}</span>
      )}
    </span>
  )
}
