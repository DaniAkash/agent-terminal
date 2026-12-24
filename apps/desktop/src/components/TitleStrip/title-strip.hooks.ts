import { useStore } from '@nanostores/react'
import { useEffect, useRef, useState } from 'react'
import { $terminalRowHeight } from '@/modules/stores/$terminalRowHeight'
import { topStripHeight } from '@/modules/window-drag/drag-strip.helpers'

/** The strip's height for the sidebar's state, sized from the column and the terminal's row height. */
export function useStripHeight(sidebarVisible: boolean) {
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
    height: topStripHeight(sidebarVisible, columnHeight, rowHeight),
  }
}
