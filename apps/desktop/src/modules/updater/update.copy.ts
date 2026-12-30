import type { LinuxDownload, UpdatePill } from '@/modules/updater/$updater'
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

const RELEASES = 'https://github.com/DaniAkash/agent-terminal/releases'

/**
 * The version-less file names every release carries, the same ones the
 * README and the website link to. Naming them under the announced tag keeps
 * the link on the version the dialog offered, and away from GitHub's
 * "latest", which a companion release can briefly be.
 */
const DOWNLOADS = {
  appimage: {
    file: 'agent-terminal-amd64.AppImage',
    confirm: 'Download AppImage',
    description: 'Download the new AppImage and run it in place of this one.',
  },
  deb: {
    file: 'agent-terminal-amd64.deb',
    confirm: 'Download .deb',
    description:
      'Download the new .deb and install it the way you installed this one.',
  },
  rpm: {
    file: 'agent-terminal-x86_64.rpm',
    confirm: 'Download .rpm',
    description:
      'Download the new .rpm and install it the way you installed this one.',
  },
  snap: {
    file: 'agent-terminal-amd64.snap',
    confirm: 'Download .snap',
    description:
      'Download the new .snap and install it with snap install, the way you installed this one.',
  },
} satisfies Record<Exclude<LinuxDownload, 'release-page'>, object>

/** What to open, and say, for an install that takes the update by download. */
export function linuxDownloadCopy(version: string, download: LinuxDownload) {
  const tag = encodeURIComponent(`v${version}`)
  if (download === 'release-page') {
    return {
      description:
        'This copy of Agent Terminal cannot update itself. Get the new version from the release page.',
      confirm: 'Open release page',
      url: `${RELEASES}/tag/${tag}`,
    }
  }
  const { file, confirm, description } = DOWNLOADS[download]
  return {
    description,
    confirm,
    url: `${RELEASES}/download/${tag}/${file}`,
  }
}
