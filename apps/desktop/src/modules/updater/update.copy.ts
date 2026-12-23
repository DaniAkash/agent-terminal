import type { UpdatePill } from '@/modules/updater/$updater'
import type { DialogCopy } from '@/modules/work/interrupt.copy'

/** Asks whether to download a new version. Nothing restarts from here. */
export function updateAvailableCopy(version: string): DialogCopy {
  return {
    title: `Version ${version} is available`,
    description:
      'Downloads in the background. Nothing restarts until you say so.',
    cancel: 'Remind me later',
    confirm: 'Download update',
  }
}

/** Asks for the restart that installs a downloaded version. */
export function updateReadyCopy(version: string): DialogCopy {
  return {
    title: 'Restart to finish the update',
    description: `Version ${version} is installed and runs after a restart.`,
    cancel: 'Not now',
    confirm: 'Restart now',
  }
}

/** The status bar pill's words for an update that needs no answer yet. */
export function updatePillLabel(pill: UpdatePill): string {
  if (pill.kind === 'downloading') return `Downloading update, ${pill.percent}%`
  return pill.staged
    ? `Update ${pill.version} ready`
    : `Update ${pill.version} available`
}
