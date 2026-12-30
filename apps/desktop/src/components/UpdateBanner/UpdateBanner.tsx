import { useStore } from '@nanostores/react'
import { X } from 'lucide-react'
import { FOCUS_RING } from '@/lib/focus-ring'
import { SELECTABLE_TEXT } from '@/lib/selectable'
import { cn } from '@/lib/utils'
import { $updater } from '@/modules/updater/$updater'

/**
 * The result of a manual "Check for Updates…" (up to date, or the check
 * failed) or of a download that failed. The launch check is silent for
 * both, so this card only answers something the user started. Downloads
 * and put-off updates live in the status bar's update pill instead.
 */
export function UpdateBanner() {
  const state = useStore($updater)
  if (state.kind !== 'up-to-date' && state.kind !== 'error') return null

  return (
    <div
      className="bg-popover shadow-popover text-label pointer-events-auto absolute right-3 bottom-10 z-20 flex w-[300px] max-w-[calc(100vw-24px)] items-start gap-2 rounded-md py-2 pr-1.5 pl-3"
      role="status"
      aria-live="polite"
    >
      <div className={cn('min-w-0 flex-1 py-0.5', SELECTABLE_TEXT)}>
        {state.kind === 'up-to-date' ? (
          <>You're up to date (v{state.currentVersion})</>
        ) : (
          <>
            <div className="text-status-error-text font-medium">
              {state.during === 'install'
                ? "Couldn't install the update"
                : "Couldn't check for updates"}
            </div>
            <div className="text-fg-2 mt-0.5 line-clamp-3">{state.message}</div>
          </>
        )}
      </div>
      <button
        type="button"
        onClick={() => $updater.set({ kind: 'idle' })}
        className={cn(
          'text-fg-2 hover:bg-hover hover:text-fg-1 active:bg-pressed flex size-6 shrink-0 items-center justify-center rounded-sm',
          FOCUS_RING,
        )}
        aria-label="Dismiss"
      >
        <X size={12} strokeWidth={1.5} />
      </button>
    </div>
  )
}
