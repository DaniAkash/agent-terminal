import { type ReactElement, type ReactNode, useRef, useState } from 'react'
import { Kbd } from '@/components/ui/kbd'
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip'

/**
 * The app's one hover hint: the shadcn tooltip on whatever element is
 * passed in, which keeps its own props. Replaces the native `title`, whose
 * look and timing belong to the OS.
 *
 * `keys` is the shortcut for the same action, drawn as a key cap after the
 * label. `onlyWhenClipped` is for a truncated label whose hint repeats it in
 * full: the hint opens only while the element's text overflows its box.
 */
export function Hint({
  label,
  keys,
  children,
  side = 'top',
  onlyWhenClipped = false,
}: {
  label: ReactNode
  keys?: string
  children: ReactElement
  side?: 'top' | 'bottom' | 'left' | 'right'
  onlyWhenClipped?: boolean
}) {
  const triggerRef = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)

  function handleOpenChange(next: boolean) {
    const el = triggerRef.current
    setOpen(
      next && (!onlyWhenClipped || (!!el && el.scrollWidth > el.clientWidth)),
    )
  }

  return (
    <TooltipProvider delay={400}>
      <Tooltip open={open} onOpenChange={handleOpenChange}>
        <TooltipTrigger ref={triggerRef} render={children} />
        <TooltipContent side={side}>
          {label}
          {keys && <Kbd>{keys}</Kbd>}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  )
}
