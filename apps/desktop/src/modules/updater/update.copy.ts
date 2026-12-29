import type { ManagedUpdate, UpdatePill } from '@/modules/updater/$updater'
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

/** Keep manual downloads and package-manager updates in their installed format. */
export function managedUpdateDetails(version: string, managed: ManagedUpdate) {
  const releases =
    'https://github.com/DaniAkash/agent-terminal/releases/download'
  const tag = encodeURIComponent(`v${version}`)
  const filename = `agent-terminal_${encodeURIComponent(version)}_amd64`
  switch (managed) {
    case 'appimage-download':
      return {
        description:
          'Download the new AppImage and replace the one you launch.',
        action: 'Download AppImage',
        url: `${releases}/${tag}/${filename}.AppImage`,
      }
    case 'snap':
      return {
        description:
          'Download the new Snap and update it through your package installer.',
        action: 'Download Snap',
        url: `${releases}/${tag}/${filename}.snap`,
      }
    case 'snap-store':
      return {
        description:
          'Snap Store installations update through snapd when the tracked channel offers this version.',
        action: 'View Snap Store',
        url: 'https://snapcraft.io/agent-terminal',
      }
    case 'aur':
      return {
        description:
          'A new release is available upstream. Update agent-terminal-bin through your AUR package manager once it publishes this version.',
        action: 'View AUR package',
        url: 'https://aur.archlinux.org/packages/agent-terminal-bin',
      }
  }
}
