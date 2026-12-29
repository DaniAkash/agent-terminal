import { useStore } from '@nanostores/react'
import { openUrl } from '@tauri-apps/plugin-opener'
import { Download, RotateCw } from 'lucide-react'
import { useState } from 'react'
import { ConfirmDialog } from '@/components/ConfirmDialog/ConfirmDialog'
import { SELECTABLE_TEXT } from '@/lib/selectable'
import { cn } from '@/lib/utils'
import { $projects } from '@/modules/stores/$projects'
import { $tabMeta } from '@/modules/stores/$tabMeta'
import { $updater, deferUpdate } from '@/modules/updater/$updater'
import { installUpdate } from '@/modules/updater/installUpdate'
import { restartForUpdate } from '@/modules/updater/restartForUpdate'
import {
  managedUpdateDetails,
  updateAvailableCopy,
  updateReadyCopy,
} from '@/modules/updater/update.copy'
import { requestInterrupt } from '@/modules/work/$interrupt'
import { collectActiveWork } from '@/modules/work/active-work'

/**
 * The update, as two decisions instead of one button.
 *
 * Downloading and restarting used to be a single action, so taking an
 * update could end a running turn with no warning. They are separate
 * here, and the restart goes through the same guard as quitting.
 */
export function UpdateDialog() {
  const [restarting, setRestarting] = useState(false)
  const [openError, setOpenError] = useState<string | null>(null)
  const [restartError, setRestartError] = useState<string | null>(null)
  const state = useStore($updater)
  const projects = useStore($projects)
  const tabMeta = useStore($tabMeta)

  // Only the two states that need an answer are modal. Progress lives in
  // the status bar: a backdrop that blocks the terminal cannot also claim the
  // user can keep working while it downloads.
  if (state.kind !== 'available' && state.kind !== 'ready-to-restart') {
    return null
  }

  async function onRestart() {
    if (restarting) return
    setRestartError(null)
    if (collectActiveWork(projects, tabMeta).length > 0) {
      $updater.set({ kind: 'idle' })
      requestInterrupt({ kind: 'restart' })
      return
    }
    setRestarting(true)
    try {
      await restartForUpdate()
    } catch (cause) {
      setRestartError(cause instanceof Error ? cause.message : String(cause))
      setRestarting(false)
    }
  }

  if (state.kind === 'available') {
    const { version, notes, managed } = state
    const copy = updateAvailableCopy(version)
    const handoff = managed && managedUpdateDetails(version, managed)

    async function confirmUpdate() {
      if (!handoff) return installUpdate()
      setOpenError(null)
      try {
        await openUrl(handoff.url)
        deferUpdate(version, false)
      } catch (cause) {
        setOpenError(cause instanceof Error ? cause.message : String(cause))
      }
    }
    return (
      <ConfirmDialog
        width="wide"
        tile={{ icon: Download, tone: 'primary' }}
        title={copy.title}
        description={handoff ? handoff.description : copy.description}
        cancelLabel={copy.cancel}
        onCancel={() => {
          setOpenError(null)
          deferUpdate(version, false)
        }}
        confirmLabel={handoff ? handoff.action : copy.confirm}
        onConfirm={() => void confirmUpdate()}
        error={openError}
      >
        {notes && (
          <p
            className={cn(
              'border-border bg-card/40 text-muted-foreground text-label rounded-md border px-2.5 py-2 whitespace-pre-line',
              SELECTABLE_TEXT,
            )}
          >
            {notes}
          </p>
        )}
      </ConfirmDialog>
    )
  }

  const { version } = state
  const copy = updateReadyCopy(version)
  return (
    <ConfirmDialog
      width="wide"
      tile={{ icon: RotateCw, tone: 'primary' }}
      title={copy.title}
      description={copy.description}
      cancelLabel={copy.cancel}
      onCancel={() => {
        setRestartError(null)
        deferUpdate(version, true)
      }}
      confirmLabel={copy.confirm}
      onConfirm={() => void onRestart()}
      pending={restarting}
      error={restartError}
    />
  )
}
