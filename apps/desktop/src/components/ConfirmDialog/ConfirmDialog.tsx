import type { LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import {
  DialogTile,
  type DialogTileTone,
} from '@/components/DialogFrame/DialogTile'
import {
  DIALOG_WIDTH,
  type DialogWidth,
} from '@/components/DialogFrame/dialog-frame.constants'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { SELECTABLE_TEXT } from '@/lib/selectable'
import { cn } from '@/lib/utils'

// White on the light theme's red and near-black on the dark theme's pink,
// both through `--background`, as the approved confirm buttons are drawn.
const DESTRUCTIVE_CONFIRM =
  'bg-destructive text-background hover:bg-destructive/85'

/**
 * The app's one confirmation. The title names the work being confirmed,
 * with its count; Cancel comes first and stays quiet; when there is a list
 * of what will be affected, it is the only part that scrolls, so the
 * buttons stay reachable however long it gets.
 */
export function ConfirmDialog({
  open = true,
  onOpenChange,
  width = 'confirm',
  tile,
  title,
  description,
  children,
  cancelLabel,
  onCancel,
  confirmLabel,
  onConfirm,
  destructive = false,
  pending = false,
  error,
}: {
  open?: boolean
  onOpenChange?: (open: boolean) => void
  width?: DialogWidth
  tile?: { icon: LucideIcon; tone: DialogTileTone }
  title: ReactNode
  description: ReactNode
  /** What the action affects. Scrolls on its own. */
  children?: ReactNode
  cancelLabel: string
  onCancel?: () => void
  confirmLabel: string
  onConfirm: () => void
  destructive?: boolean
  pending?: boolean
  error?: string | null
}) {
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent
        className={cn(
          'flex max-h-[min(32rem,calc(100vh-4rem))] flex-col gap-0',
          DIALOG_WIDTH[width],
        )}
      >
        <AlertDialogHeader className="flex shrink-0 flex-row items-start gap-3 text-left">
          {tile && <DialogTile icon={tile.icon} tone={tile.tone} />}
          <span className="min-w-0 flex-1">
            <AlertDialogTitle>{title}</AlertDialogTitle>
            <AlertDialogDescription className="mt-0.5">
              {description}
            </AlertDialogDescription>
          </span>
        </AlertDialogHeader>

        {children && (
          <div className="-mx-1 mt-3.5 min-h-0 flex-1 overflow-y-auto px-1">
            {children}
          </div>
        )}

        {error && (
          <p
            role="alert"
            className={cn(
              'text-destructive text-body mt-3 shrink-0',
              SELECTABLE_TEXT,
            )}
          >
            {error}
          </p>
        )}

        <AlertDialogFooter className="mt-4 shrink-0">
          <AlertDialogCancel disabled={pending} onClick={onCancel}>
            {cancelLabel}
          </AlertDialogCancel>
          <AlertDialogAction
            disabled={pending}
            className={cn(destructive && DESTRUCTIVE_CONFIRM)}
            onClick={onConfirm}
          >
            {confirmLabel}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
