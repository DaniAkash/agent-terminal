import { atom } from 'nanostores'
import type { ActiveMobileTabsMap } from '@/modules/mobile-activity/mobile-activity.types'

/** Phones on each terminal, keyed by runtime key, as the WSS server reports. */
export const $activeMobileTabs = atom<ActiveMobileTabsMap>({})
