import { atom, computed } from 'nanostores'

/**
 * A Linux install the updater cannot replace, so the update opens a
 * download instead: the file it was installed from, or the release page
 * when there is no single file to name. Mirrors `UpdateDelivery` in
 * `commands.rs`.
 */
export type LinuxDownload = 'appimage' | 'deb' | 'rpm' | 'snap' | 'release-page'
export type UpdateDelivery = 'in-app' | LinuxDownload

export type UpdaterState =
  | { kind: 'idle' }
  | { kind: 'checking' }
  | {
      kind: 'available'
      version: string
      notes: string
      /** Set when this install takes the update by download, not in-app. */
      download?: LinuxDownload
    }
  | { kind: 'downloading'; progress: number }
  /** Downloaded and staged. The restart is the user's to make. */
  | { kind: 'ready-to-restart'; version: string }
  /** `during: 'install'` marks a failed download or install, not a check. */
  | { kind: 'error'; message: string; during?: 'install' }
  | { kind: 'up-to-date'; currentVersion: string }

export const $updater = atom<UpdaterState>({ kind: 'idle' })

// Sticky session flag so the launch auto-check fires exactly once per
// app process. Manual menu-triggered checks ignore it.
export const $hasCheckedThisSession = atom<boolean>(false)

/**
 * An update the user put off, kept so the status bar can offer it again.
 *
 * Dismissing used to set the state to idle, and because the launch check
 * is sticky for the process that meant Later never came back. Holding
 * the pending update here is what makes Later a deferral rather than an
 * erasure.
 */
export const $deferredUpdate = atom<DeferredUpdate | null>(null)

export type DeferredUpdate = {
  version: string
  staged: boolean
  download?: LinuxDownload
}

export function deferUpdate(version: string, staged: boolean): void {
  const state = $updater.get()
  const download = state.kind === 'available' ? state.download : undefined
  $deferredUpdate.set({ version, staged, ...(download && { download }) })
  $updater.set({ kind: 'idle' })
}

/** Put the deferred update back on screen, from the status bar. */
export function resumeDeferredUpdate(): void {
  const deferred = $deferredUpdate.get()
  if (!deferred) return
  $updater.set(
    deferred.staged
      ? { kind: 'ready-to-restart', version: deferred.version }
      : {
          kind: 'available',
          version: deferred.version,
          notes: '',
          ...(deferred.download && { download: deferred.download }),
        },
  )
}

/** The status bar's quiet update notice. */
export type UpdatePill =
  | { kind: 'deferred'; version: string; staged: boolean }
  | { kind: 'downloading'; percent: number }

/**
 * Whether the status bar shows an update pill, and which.
 *
 * Only the states that need no answer get one. Available and ready to
 * restart are the dialog's while it is open; once put off they come back
 * here, and a download in progress stays here so it never blocks the
 * terminal.
 */
export function updatePillFor(
  state: UpdaterState,
  deferred: DeferredUpdate | null,
): UpdatePill | null {
  if (state.kind === 'downloading') {
    return { kind: 'downloading', percent: Math.round(state.progress * 100) }
  }
  if (state.kind === 'idle' && deferred) {
    return { kind: 'deferred', ...deferred }
  }
  return null
}

export const $updatePill = computed([$updater, $deferredUpdate], updatePillFor)
