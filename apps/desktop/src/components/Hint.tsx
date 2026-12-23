import type { ReactElement, ReactNode } from 'react'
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
 */
export function Hint({
  label,
  children,
  side = 'top',
}: {
  label: ReactNode
  children: ReactElement
  side?: 'top' | 'bottom' | 'left' | 'right'
}) {
  return (
    <TooltipProvider delay={400}>
      <Tooltip>
        <TooltipTrigger render={children} />
        <TooltipContent side={side}>{label}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  )
}
