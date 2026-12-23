import { useStore } from '@nanostores/react'
import { relaunch } from '@tauri-apps/plugin-process'
import { TriangleAlert } from 'lucide-react'
import { useState } from 'react'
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
import { $projects } from '@/modules/stores/$projects'
import { $tabMeta } from '@/modules/stores/$tabMeta'
import {
  $interrupt,
  dismissInterrupt,
  type InterruptIntent,
} from '@/modules/work/$interrupt'
import { type ActiveWork, collectActiveWork } from '@/modules/work/active-work'
import { confirmCloseTab } from '@/modules/work/close-tab'
import { interruptCopy } from '@/modules/work/interrupt.copy'
import { quitApp } from '@/modules/work/quit-app'

/**
 * The one confirmation behind quitting, closing a tab and restarting for
 * an update. It names what is about to be interrupted, because "are you
 * sure" is not a question anyone can answer.
 */
export function ConfirmInterrupt() {
  const intent = useStore($interrupt)
  // Split so the body takes a non-null intent as a prop: control flow
  // does not narrow into the click handler otherwise.
  if (!intent) return null
  return <InterruptDialog intent={intent} />
}

function InterruptDialog({ intent }: { intent: InterruptIntent }) {
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const projects = useStore($projects)
  const tabMeta = useStore($tabMeta)

  const all = collectActiveWork(projects, tabMeta)
  const work =
    intent.kind === 'close-tab'
      ? all.filter(
          (w) => w.projectId === intent.projectId && w.tabId === intent.tabId,
        )
      : all
  const copy = interruptCopy(intent, work)

  async function onConfirm() {
    if (pending) return
    setPending(true)
    setError(null)
    try {
      if (intent.kind === 'quit') {
        await quitApp()
        return
      }
      if (intent.kind === 'restart') {
        await relaunch()
        return
      }
      confirmCloseTab(intent.projectId, intent.tabId)
      dismissInterrupt()
    } catch (cause) {
      setError(
        `Unable to ${intent.kind === 'quit' ? 'quit' : 'complete this action'}: ${String(cause)}`,
      )
      setPending(false)
    }
  }

  return (
    <AlertDialog
      open
      onOpenChange={(open) => {
        if (!open && !pending) dismissInterrupt()
      }}
    >
      <AlertDialogContent className="flex max-h-[min(32rem,calc(100vh-4rem))] flex-col gap-0 sm:max-w-md">
        <AlertDialogHeader className="flex shrink-0 flex-row items-start gap-3 space-y-0 text-left">
          <span
            aria-hidden
            className="bg-muted text-status-warning mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-md"
          >
            <TriangleAlert size={17} />
          </span>
          <span className="min-w-0 flex-1">
            <AlertDialogTitle>{copy.title}</AlertDialogTitle>
            <AlertDialogDescription className="mt-1.5">
              {copy.description}
            </AlertDialogDescription>
          </span>
        </AlertDialogHeader>

        {/* The number of busy tabs is unbounded, so the list is the only
            thing that scrolls and the buttons stay reachable. */}
        {work.length > 0 && (
          <div className="-mx-1 mt-3.5 min-h-0 flex-1 overflow-y-auto px-1">
            <ul className="divide-border border-border divide-y overflow-hidden rounded-md border">
              {work.map((item) => (
                <WorkRow key={`${item.projectId}:${item.tabId}`} work={item} />
              ))}
            </ul>
          </div>
        )}

        <AlertDialogFooter className="mt-4 shrink-0">
          <AlertDialogCancel disabled={pending}>
            {copy.cancel}
          </AlertDialogCancel>
          <AlertDialogAction
            disabled={pending}
            variant="destructive"
            onClick={onConfirm}
          >
            {copy.confirm}
          </AlertDialogAction>
        </AlertDialogFooter>
        {error && (
          <p role="alert" className="text-destructive text-body mt-3">
            {error}
          </p>
        )}
      </AlertDialogContent>
    </AlertDialog>
  )
}

function WorkRow({ work }: { work: ActiveWork }) {
  return (
    <li className="bg-card/40 flex items-center gap-2.5 px-2.5 py-2">
      <span
        aria-hidden
        className={`size-1.5 shrink-0 rounded-full ${
          work.reason === 'awaiting'
            ? 'bg-status-awaiting'
            : 'bg-status-running'
        }`}
      />
      <span className="min-w-0 flex-1 overflow-hidden">
        <span className="text-label block truncate">
          {work.tabLabel}{' '}
          <span className="text-muted-foreground">{work.projectName}</span>
        </span>
        <span className="text-muted-foreground text-mono-caption block truncate font-mono">
          {work.detail}
        </span>
      </span>
      {work.elapsed && (
        <span className="text-muted-foreground text-mono-caption shrink-0 font-mono">
          {work.elapsed}
        </span>
      )}
    </li>
  )
}
