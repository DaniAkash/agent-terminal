import { useStore } from '@nanostores/react'
import { useEffect, useRef, useState } from 'react'
import { TERMINAL_PADDING } from '@/constants/layout'
import { $terminalRowHeight } from '@/modules/stores/$terminalRowHeight'
import { dragStripHeight } from '@/modules/window-drag/drag-strip.helpers'

/** The strip's height for a minimum, sized to absorb the terminal's leftover rows. */
export function useStripHeight(minHeight: number) {
  const ref = useRef<HTMLDivElement>(null)
  const rowHeight = useStore($terminalRowHeight)
  const [columnHeight, setColumnHeight] = useState(0)

  // The column's height follows the window, which only a ResizeObserver reports.
  useEffect(() => {
    const column = ref.current?.parentElement
    if (!column) return
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setColumnHeight(entry.contentRect.height)
    })
    observer.observe(column)
    return () => observer.disconnect()
  }, [])

  return {
    ref,
    height: dragStripHeight(
      columnHeight,
      rowHeight,
      minHeight,
      TERMINAL_PADDING.bottom,
    ),
  }
}
