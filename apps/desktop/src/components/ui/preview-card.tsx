import { PreviewCard as BasePreviewCard } from '@base-ui/react/preview-card'
import type { ReactElement, ReactNode } from 'react'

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
 */
export function PreviewCard({
  render,
  children,
  content,
}: {
  /** The element the trigger's props merge onto. */
  render: ReactElement
  /** What the trigger shows, which is the row itself. */
  children: ReactNode
  /** What the card shows. */
  content: ReactNode
}) {
  return (
    <BasePreviewCard.Root>
      <BasePreviewCard.Trigger render={render} delay={200} closeDelay={200}>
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
            className="bg-popover border-border text-popover-foreground rounded-lg border p-2 shadow-lg outline-none"
            style={{ width: 'min(340px, calc(100vw - 24px))' }}
          >
            {content}
          </BasePreviewCard.Popup>
        </BasePreviewCard.Positioner>
      </BasePreviewCard.Portal>
    </BasePreviewCard.Root>
  )
}
