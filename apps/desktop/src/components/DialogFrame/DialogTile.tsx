import type { LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'

const TONE = {
  warning: 'bg-status-warning/14 text-status-warning',
  primary: 'bg-primary-soft text-primary',
} as const

export type DialogTileTone = keyof typeof TONE

/** The optional 32px icon tile that leads a dialog's title. */
export function DialogTile({
  icon: Icon,
  tone,
}: {
  icon: LucideIcon
  tone: DialogTileTone
}) {
  return (
    <span
      aria-hidden
      className={cn(
        'flex size-8 shrink-0 items-center justify-center rounded-sm',
        TONE[tone],
      )}
    >
      <Icon size={16} />
    </span>
  )
}
