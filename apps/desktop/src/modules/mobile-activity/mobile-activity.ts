import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { $activeMobileTabs } from '@/modules/stores/$mobileActivity'
import type { ActiveMobileTabsMap } from './mobile-activity.types'

let installed = false

/**
 * Hydrate phone presence and keep it live from the Rust WSS server, which
 * sends an update only when something visible changed. Idempotent.
 */
export function installMobileActivityListener(): void {
  if (installed) return
  installed = true

  void invoke<ActiveMobileTabsMap>('list_active_mobile_tabs')
    .then((tabs) => $activeMobileTabs.set(tabs))
    .catch(() => {})

  void listen<ActiveMobileTabsMap>('wss:mobile_subscriptions', (event) =>
    $activeMobileTabs.set(event.payload),
  )
  void listen<ActiveMobileTabsMap>('wss:mobile_subscriptions_pruned', (event) =>
    $activeMobileTabs.set(event.payload),
  )
}
