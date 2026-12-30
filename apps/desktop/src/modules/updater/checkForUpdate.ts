import { getVersion } from '@tauri-apps/api/app'
import { check } from '@tauri-apps/plugin-updater'
import {
  $deferredUpdate,
  $updater,
  resumeDeferredUpdate,
  type UpdateDelivery,
} from '@/modules/updater/$updater'

/**
 * The feed entry a download-only Linux install reads. Only its version is
 * used: the AppImage is the one Linux file in the feed, and installing its
 * bytes over a .deb or .rpm install is exactly what must never happen.
 */
const DOWNLOAD_TARGET = 'linux-x86_64-appimage'

/**
 * Hit the updater endpoint and feed the result into `$updater`.
 *
 * Two independent suppression flags shape the startup-vs-manual UX:
 *
 * - `silentOnFailure` — startup check stays quiet when offline / endpoint
 *   down; manual check surfaces the error so the user knows their click
 *   did something.
 * - `silentOnUpToDate` — startup check stays quiet when there's nothing
 *   to install (the common case on every cold launch); manual check
 *   surfaces a "You're up to date (vX.Y.Z)" confirmation so the click
 *   has visible feedback.
 *
 * Both flags default to `false` so explicit/manual callers get loud
 * behaviour for both outcomes.
 *
 * `delivery` comes from the `update_delivery` command. An in-app install
 * lets the plugin pick its own feed entry; any other install reads the
 * AppImage entry for the version and is offered a download.
 */
export async function checkForUpdate(opts?: {
  delivery?: UpdateDelivery
  silentOnFailure?: boolean
  silentOnUpToDate?: boolean
}): Promise<void> {
  if (updateInHand(opts?.silentOnUpToDate ?? false)) return
  const delivery = opts?.delivery ?? 'in-app'
  $updater.set({ kind: 'checking' })
  try {
    const update = await (delivery === 'in-app'
      ? check()
      : check({ target: DOWNLOAD_TARGET }))
    if (!update) {
      if (opts?.silentOnUpToDate) {
        $updater.set({ kind: 'idle' })
        return
      }
      // Surface the currently-installed version so the menu-triggered
      // "you're up to date" toast can show what the user is on.
      const currentVersion = await getVersion()
      $updater.set({ kind: 'up-to-date', currentVersion })
      return
    }
    $updater.set({
      kind: 'available',
      version: update.version,
      notes: update.body ?? '',
      ...(delivery !== 'in-app' && { download: delivery }),
    })
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    if (opts?.silentOnFailure) {
      // biome-ignore lint/suspicious/noConsole: silent-failure path needs a breadcrumb in devtools
      console.warn('[updater] check failed:', message)
      $updater.set({ kind: 'idle' })
      return
    }
    $updater.set({ kind: 'error', message })
  }
}

/**
 * Whether a check now would only get in the way of an update already in
 * hand. A downloaded update needs its restart, not a second download, so a
 * check the user asked for shows the restart dialog again. A check during a
 * download would replace the progress the status bar shows.
 */
function updateInHand(silent: boolean): boolean {
  if ($deferredUpdate.get()?.staged) {
    if (!silent) resumeDeferredUpdate()
    return true
  }
  return $updater.get().kind === 'downloading'
}
