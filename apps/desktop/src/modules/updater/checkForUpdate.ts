import { getVersion } from '@tauri-apps/api/app'
import { check } from '@tauri-apps/plugin-updater'
import {
  $deferredUpdate,
  $updater,
  type UpdateDelivery,
} from '@/modules/updater/$updater'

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
 */
export async function checkForUpdate(opts?: {
  delivery?: UpdateDelivery
  silentOnFailure?: boolean
  silentOnUpToDate?: boolean
}): Promise<void> {
  if (
    $deferredUpdate.get()?.staged ||
    ['checking', 'downloading'].includes($updater.get().kind)
  ) {
    return
  }
  $updater.set({ kind: 'checking' })
  try {
    const delivery = opts?.delivery ?? 'in-app'
    const target = {
      'in-app': undefined,
      'appimage-download': 'linux-x86_64-appimage',
      aur: 'linux-x86_64-deb',
      snap: 'linux-x86_64-snap',
      'snap-store': 'linux-x86_64-snap',
    }[delivery]
    const update = await (target ? check({ target }) : check())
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
      ...(delivery !== 'in-app' && { managed: delivery }),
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
