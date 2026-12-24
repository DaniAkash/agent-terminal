import { useStore } from '@nanostores/react'
import { ChevronDown, ChevronUp, X } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { useHotkeys } from 'react-hotkeys-hook'
import { Hint } from '@/components/Hint'
import { FOCUS_RING } from '@/lib/focus-ring'
import { cn } from '@/lib/utils'
import { Keys } from '@/modules/keymap/keys'
import {
  $activeSearch,
  closeSearch,
  setSearchQuery,
} from '@/modules/stores/$activeSearch'
import { getActiveTerminalHandle } from '@/modules/stores/$activeTerminal'

const FIND_BUTTON = cn(
  'text-fg-2 hover:bg-hover hover:text-fg-1 active:bg-pressed flex size-6 items-center justify-center rounded-xs',
  FOCUS_RING,
)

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
    <div className="bg-popover shadow-popover absolute top-2 right-2 z-10 flex items-center gap-0.5 rounded-md p-1">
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
        className="text-body w-48 bg-transparent px-1.5 outline-none"
        placeholder="Find in terminal"
      />
      <Hint label="Previous match" keys="⇧↩" side="bottom">
        <button
          type="button"
          onClick={() => getActiveTerminalHandle()?.searchPrevious()}
          className={FIND_BUTTON}
          aria-label="Previous match"
        >
          <ChevronUp size={14} aria-hidden="true" />
        </button>
      </Hint>
      <Hint label="Next match" keys="↩" side="bottom">
        <button
          type="button"
          onClick={() => getActiveTerminalHandle()?.searchNext()}
          className={FIND_BUTTON}
          aria-label="Next match"
        >
          <ChevronDown size={14} aria-hidden="true" />
        </button>
      </Hint>
      <Hint label="Close" keys="Esc" side="bottom">
        <button
          type="button"
          onClick={() => {
            closeSearch()
            getActiveTerminalHandle()?.focus()
          }}
          className={FIND_BUTTON}
          aria-label="Close find"
        >
          <X size={14} aria-hidden="true" />
        </button>
      </Hint>
    </div>
  )
}
