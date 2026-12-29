import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { useEffect } from 'react'
import {
  $hasCheckedThisSession,
  type UpdateDelivery,
} from '@/modules/updater/$updater'
import { checkForUpdate } from '@/modules/updater/checkForUpdate'

/** Check once after startup and handle the native manual-check event. */
export function useUpdaterWiring(): void {
  useEffect(() => {
    let mounted = true
    const updateDelivery = invoke<UpdateDelivery | null>(
      'update_delivery',
    ).catch(() => null)
    const timer = setTimeout(async () => {
      const delivery = await updateDelivery
      if (!delivery || !mounted || $hasCheckedThisSession.get()) return
      $hasCheckedThisSession.set(true)
      void checkForUpdate({
        delivery,
        silentOnFailure: true,
        silentOnUpToDate: true,
      })
    }, 3000)
    const unlisten = listen('menu:check-for-updates', async () => {
      const delivery = await updateDelivery
      if (delivery && mounted) void checkForUpdate({ delivery })
    })

    return () => {
      mounted = false
      clearTimeout(timer)
      unlisten.then((fn) => fn()).catch(() => {})
    }
  }, [])
}
