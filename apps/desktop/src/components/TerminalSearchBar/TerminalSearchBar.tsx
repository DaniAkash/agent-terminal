import { useStore } from '@nanostores/react'
import { useEffect, useRef } from 'react'
import { useHotkeys } from 'react-hotkeys-hook'
import { FOCUS_RING } from '@/lib/focus-ring'
import { cn } from '@/lib/utils'
import { Keys } from '@/modules/keymap/keys'
import {
  $activeSearch,
  closeSearch,
  setSearchQuery,
} from '@/modules/stores/$activeSearch'
import { getActiveTerminalHandle } from '@/modules/stores/$activeTerminal'

/**
 * Floating overlay that opens via Cmd+F over the active terminal. Drives
 * wterm's own search through the active-terminal handle registry. Esc
 * (or the close button) returns focus to the terminal.
 */
export function TerminalSearchBar() {
  const search = useStore($activeSearch)
  const inputRef = useRef<HTMLInputElement>(null)
  // Re-focus only when the bar opens or the active tab changes — depending
  // on `search` directly would yank focus on every keystroke as the user
  // types into the input.
  const tabKey = search?.tabKey
  useEffect(() => {
    if (tabKey) inputRef.current?.focus()
  }, [tabKey])

  useHotkeys(
    Keys.Escape,
    () => {
      if (!search) return
      closeSearch()
      getActiveTerminalHandle()?.focus()
    },
    { enableOnFormTags: true, enabled: !!search },
  )

  if (!search) return null

  return (
    <div className="border-border bg-popover absolute top-2 right-2 z-10 flex items-center gap-1 rounded-md border px-2 py-1 shadow-md">
      <input
        ref={inputRef}
        value={search.query}
        onChange={(e) => {
          setSearchQuery(e.target.value)
          // Live-search: incremental:true makes the addon expand the
          // existing selection while the growing query still matches it,
          // so the highlight stays anchored to the current match instead
          // of bouncing forward through the buffer on every keystroke.
          getActiveTerminalHandle()?.searchNext({ incremental: true })
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            if (e.shiftKey) getActiveTerminalHandle()?.searchPrevious()
            else getActiveTerminalHandle()?.searchNext()
          }
        }}
        className="text-body w-48 bg-transparent outline-none"
        placeholder="Find"
      />
      <button
        type="button"
        onClick={() => getActiveTerminalHandle()?.searchPrevious()}
        className={cn(
          'hover:bg-hover active:bg-pressed text-label rounded px-1',
          FOCUS_RING,
        )}
        title="Previous (⇧⏎)"
        aria-label="Previous match"
      >
        ↑
      </button>
      <button
        type="button"
        onClick={() => getActiveTerminalHandle()?.searchNext()}
        className={cn(
          'hover:bg-hover active:bg-pressed text-label rounded px-1',
          FOCUS_RING,
        )}
        title="Next (⏎)"
        aria-label="Next match"
      >
        ↓
      </button>
      <button
        type="button"
        onClick={() => {
          closeSearch()
          getActiveTerminalHandle()?.focus()
        }}
        className={cn(
          'hover:bg-hover active:bg-pressed text-label rounded px-1',
          FOCUS_RING,
        )}
        title="Close (Esc)"
        aria-label="Close find"
      >
        ✕
      </button>
    </div>
  )
}
