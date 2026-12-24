import { runtimeKeyOf } from '@/screens/workspace/workspace.helpers'
import type { Project } from '@/screens/workspace/workspace.types'
import type {
  ActiveMobileTabsMap,
  DevicePresence,
  MobileSubscriberInfo,
} from './mobile-activity.types'

function deviceKey(dev: MobileSubscriberInfo): string {
  return dev.device_id ?? `${dev.device_name}:${dev.connection_id}`
}

/** One entry per phone, preferring the one where it is Online. */
export function dedupeDevices(
  devices: MobileSubscriberInfo[],
): MobileSubscriberInfo[] {
  const byKey = new Map<string, MobileSubscriberInfo>()
  for (const dev of devices) {
    const key = deviceKey(dev)
    const existing = byKey.get(key)
    if (!existing || (existing.status === 'idle' && dev.status === 'online')) {
      byKey.set(key, dev)
    }
  }
  return [...byKey.values()]
}

/** Each connected phone once, on the terminal it is most present on. */
export function presenceByDevice(
  tabs: ActiveMobileTabsMap,
): Map<string, DevicePresence> {
  const out = new Map<string, DevicePresence>()
  for (const [runtimeKey, devs] of Object.entries(tabs)) {
    for (const dev of devs) {
      const key = deviceKey(dev)
      const existing = out.get(key)
      if (
        !existing ||
        (existing.dev.status === 'idle' && dev.status === 'online')
      ) {
        out.set(key, { dev, runtimeKey })
      }
    }
  }
  return out
}

/** Phones on one tab. */
export function devicesOnTab(
  tabs: ActiveMobileTabsMap,
  projectId: string,
  tab: Pick<Project['tabs'][number], 'id' | 'runtimeKey'>,
): MobileSubscriberInfo[] {
  return dedupeDevices(tabs[runtimeKeyOf(projectId, tab)] ?? [])
}

/** Phones on any tab of a project. */
export function devicesInProject(
  tabs: ActiveMobileTabsMap,
  project: Pick<Project, 'id' | 'tabs'>,
): MobileSubscriberInfo[] {
  return dedupeDevices(
    project.tabs.flatMap((tab) => tabs[runtimeKeyOf(project.id, tab)] ?? []),
  )
}

/** Every connected phone. */
export function allDevices(tabs: ActiveMobileTabsMap): MobileSubscriberInfo[] {
  return dedupeDevices(Object.values(tabs).flat())
}

/**
 * Where a paired phone is right now: its status and the runtime key of the
 * terminal it is on. Null when presence does not know the phone: it tracks
 * phones from their first tab on, so a phone that is connected but has not
 * opened a tab yet is unknown, not offline.
 */
export function presenceOfDevice(
  tabs: ActiveMobileTabsMap,
  deviceId: string,
): DevicePresence | null {
  for (const presence of presenceByDevice(tabs).values()) {
    if (presence.dev.device_id === deviceId) return presence
  }
  return null
}
