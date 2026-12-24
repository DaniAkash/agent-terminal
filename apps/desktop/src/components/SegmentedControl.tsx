import { FOCUS_RING_INSET } from '@/lib/focus-ring'
import { cn } from '@/lib/utils'

/**
 * The app's one segmented control: a track with a raised pill for the
 * current option. Each option is a self-labelled button carrying
 * `aria-pressed`, which is all a screen reader needs for a two or three
 * way switch, so there is no extra group role repeating the labels.
 */
export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  className,
}: {
  options: ReadonlyArray<{ value: T; label: string }>
  value: T
  onChange: (value: T) => void
  className?: string
}) {
  return (
    <div
      className={cn(
        'border-border bg-selected flex h-6 items-center gap-0.5 rounded-sm border p-0.5',
        className,
      )}
    >
      {options.map((opt) => {
        const active = value === opt.value
        return (
          <button
            key={opt.value}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(opt.value)}
            className={cn(
              'text-label h-full flex-1 rounded-xs px-2 leading-none font-medium transition-colors duration-(--dur-fast) ease-(--ease-standard)',
              active
                ? 'bg-background text-fg-1 shadow-sm'
                : 'text-fg-2 hover:text-fg-1',
              FOCUS_RING_INSET,
            )}
          >
            {opt.label}
          </button>
        )
      })}
    </div>
  )
}
