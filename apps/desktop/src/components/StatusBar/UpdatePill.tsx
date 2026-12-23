import { FOCUS_RING } from '@/lib/focus-ring'
import { cn } from '@/lib/utils'
import {
  resumeDeferredUpdate,
  type UpdatePill as UpdatePillState,
} from '@/modules/updater/$updater'

const PILL =
  'text-fg-1 bg-hover inline-flex h-[18px] shrink-0 items-center gap-1.5 rounded-full px-2 shadow-[inset_0_0_0_1px_var(--window-border)]'

/**
 * The update notice that needs no answer yet: a download in progress, or an
 * update the user put off. Clicking a put-off update reopens its dialog.
 */
export function UpdatePill({ pill }: { pill: UpdatePillState }) {
  if (pill.kind === 'downloading') {
    return (
      <span role="status" className={PILL}>
        <span
          aria-hidden="true"
          className="bg-primary size-[5px] rounded-full"
        />
        Downloading update, {pill.percent}%
      </span>
    )
  }
  return (
    <button
      type="button"
      onClick={resumeDeferredUpdate}
      className={cn(
        PILL,
        'hover:bg-selected active:bg-pressed transition-colors duration-(--dur-fast)',
        FOCUS_RING,
      )}
    >
      <span aria-hidden="true" className="bg-primary size-[5px] rounded-full" />
      {pill.staged
        ? `Update ${pill.version} ready`
        : `Update ${pill.version} available`}
    </button>
  )
}
