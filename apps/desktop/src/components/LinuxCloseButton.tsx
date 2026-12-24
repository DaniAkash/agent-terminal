import { getCurrentWindow } from '@tauri-apps/api/window'
import { X } from 'lucide-react'
import { Hint } from '@/components/Hint'
import { FOCUS_RING } from '@/lib/focus-ring'
import { cn } from '@/lib/utils'
import { isLinux } from '@/modules/platform'

/**
 * Linux builds keep an in-app close button, at the trailing edge of the
 * sidebar header or, with the sidebar hidden, of the title strip.
 */
export function LinuxCloseButton() {
  if (!isLinux) return null

  return (
    <Hint label="Close Agent Terminal" side="bottom">
      <button
        type="button"
        aria-label="Close Agent Terminal"
        className={cn(
          'text-fg-2 hover:bg-status-error hover:text-background flex size-6 shrink-0 items-center justify-center rounded-sm transition-colors duration-(--dur-fast)',
          FOCUS_RING,
        )}
        onClick={() => void getCurrentWindow().close()}
      >
        <X aria-hidden="true" size={14} />
      </button>
    </Hint>
  )
}
