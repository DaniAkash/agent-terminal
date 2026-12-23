import { useStore } from '@nanostores/react'
import { relaunch } from '@tauri-apps/plugin-process'
import { TriangleAlert } from 'lucide-react'
import { useState } from 'react'
import { ConfirmDialog } from '@/components/ConfirmDialog/ConfirmDialog'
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
    <ConfirmDialog
      width="interrupt"
      tile={{ icon: TriangleAlert, tone: 'warning' }}
      title={copy.title}
      description={copy.description}
      cancelLabel={copy.cancel}
      confirmLabel={copy.confirm}
      onConfirm={onConfirm}
      destructive
      pending={pending}
      error={error}
      onOpenChange={(open) => {
        if (!open && !pending) dismissInterrupt()
      }}
    >
      {work.length > 0 && (
        <ul className="divide-border border-border divide-y overflow-hidden rounded-md border">
          {work.map((item) => (
            <WorkRow key={`${item.projectId}:${item.tabId}`} work={item} />
          ))}
        </ul>
      )}
    </ConfirmDialog>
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
