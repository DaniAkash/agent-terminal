import { PreviewCard as BasePreviewCard } from '@base-ui/react/preview-card'
import { type ReactElement, type ReactNode, useRef, useState } from 'react'

/**
 * A hover card, with the parameters the agent-usage button proved.
 *
 * `side="right"` is the one that matters for a sidebar: the sidebar is
 * on the left edge, so a card opening above or below a row near the top
 * or bottom has nowhere to go, while the terminal area beside it always
 * does. `collisionPadding` keeps the last row's card on screen.
 *
 * The delays are the same on both ends. Opening slowly enough that
 * dragging the pointer down a list of twenty sessions does not flash
 * twenty cards, and closing slowly enough that the pointer can cross the
 * gap between the row and the card it opened.
 *
 * A part of the trigger marked `data-preview-quiet` has a hint of its own,
 * so the card stays shut while the pointer is over it.
 *
 * `disabled` keeps it shut, which matters beyond looks: an open card takes
 * Escape on its trigger and stops it there, so a keyboard drag of the row
 * would not see it.
 */
export function PreviewCard({
  render,
  children,
  content,
  disabled = false,
}: {
  /** The element the trigger's props merge onto. */
  render: ReactElement
  /** What the trigger shows, which is the row itself. */
  children: ReactNode
  /** What the card shows. */
  content: ReactNode
  /** Keeps the card shut, for example while its row is dragged. */
  disabled?: boolean
}) {
  const [open, setOpen] = useState(false)
  const overQuiet = useRef(false)

  return (
    <BasePreviewCard.Root
      open={open && !disabled}
      onOpenChange={(next) => setOpen(next && !overQuiet.current && !disabled)}
    >
      <BasePreviewCard.Trigger
        render={render}
        delay={200}
        closeDelay={200}
        onPointerOver={(e) => {
          overQuiet.current =
            e.target instanceof Element &&
            e.target.closest('[data-preview-quiet]') !== null
          if (overQuiet.current) setOpen(false)
        }}
      >
        {children}
      </BasePreviewCard.Trigger>
      <BasePreviewCard.Portal>
        <BasePreviewCard.Positioner
          side="right"
          align="start"
          sideOffset={8}
          collisionPadding={12}
          className="z-50"
        >
          <BasePreviewCard.Popup
            className="bg-popover text-popover-foreground shadow-popover rounded-md p-2 outline-none"
            style={{ width: 'min(340px, calc(100vw - 24px))' }}
          >
            {content}
          </BasePreviewCard.Popup>
        </BasePreviewCard.Positioner>
      </BasePreviewCard.Portal>
    </BasePreviewCard.Root>
  )
}
