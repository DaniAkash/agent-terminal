/**
 * `online`: the phone has the tab open. `idle`: it is still connected but
 * has been off every terminal for a minute. Decided by the Rust WSS server
 * (`MobileTabSubscriptions`); the desktop only shows it.
 */
export type MobilePresenceStatus = 'online' | 'idle'

export interface MobileSubscriberInfo {
  connection_id: number
  device_id: string | null
  device_name: string
  platform: string
  model: string | null
  peer_ip: string | null
  status: MobilePresenceStatus
  last_active_at: number
}

/** Phones on each terminal, keyed by the terminal's runtime key. */
export type ActiveMobileTabsMap = Record<string, MobileSubscriberInfo[]>

/** A phone as presence sees it: its record and the terminal it is on. */
export interface DevicePresence {
  dev: MobileSubscriberInfo
  runtimeKey: string
}
