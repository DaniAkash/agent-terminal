import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { useEffect } from 'react'
import { $hasCheckedThisSession } from '@/modules/updater/$updater'
import { checkForUpdate } from '@/modules/updater/checkForUpdate'

/** Check once after startup and handle the native manual-check event. */
export function useUpdaterWiring(): void {
  useEffect(() => {
    let mounted = true
    const canUpdate = invoke<boolean>('can_self_update').catch(() => false)
    const timer = setTimeout(async () => {
      if (!(await canUpdate) || !mounted || $hasCheckedThisSession.get()) return
      $hasCheckedThisSession.set(true)
      void checkForUpdate({ silentOnFailure: true, silentOnUpToDate: true })
    }, 3000)
    const unlisten = listen('menu:check-for-updates', async () => {
      if ((await canUpdate) && mounted) void checkForUpdate()
    })

    return () => {
      mounted = false
      clearTimeout(timer)
      unlisten.then((fn) => fn()).catch(() => {})
    }
  }, [])
}
