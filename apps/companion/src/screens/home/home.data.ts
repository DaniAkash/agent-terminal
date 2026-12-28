import { useStore } from '@nanostores/react'
import { router } from 'expo-router'
import { Alert } from 'react-native'
import { $activeDevice, clearDevice } from '@/modules/stores/$devices'
import { $session } from '@/modules/stores/$session'
import {
  disconnect,
  disconnectByUser,
  reconnectFresh,
} from '@/modules/wss/client'
import { homeKind } from './home.helpers'

/**
 * Home screen state, driven by `$activeDevice` (has a paired record?) and
 * `$session.status` (WSS live?). See `homeKind` for the split:
 *
 * - `unpaired`: no DeviceRecord in secure-store; show the CTA.
 * - `connecting`: device present but the resolver ladder is still
 *   working (or the client is mid-auth). Show a spinner + hint.
 * - `connected`: WSS is up; show the projects/stats/disconnect UI.
 * - `unreachable`: device present, ladder exhausted or auth failed.
 *   Show retry.
 * - `disconnected`: the person tapped Disconnect. Show Reconnect.
 */
export function useHomeData() {
  const session = useStore($session)
  const device = useStore($activeDevice)
  const record = device.record
  const kind = homeKind({ hasRecord: record !== null, status: session.status })

  return {
    kind,
    session,
    device,
    hint: record?.deviceHint ?? null,
    projectCount: session.projects.length,
    // Includes sleeping tabs (tabs defined in projects.json but not
    // currently spawned). Matches the desktop sidebar's "defined" count.
    tabCount: session.projects.reduce((n, p) => n + p.tabs.length, 0),
    disconnect: disconnectByUser,
    /** Kick the resolver ladder again, from Unreachable or Disconnected. */
    retry: () => {
      if (record) void reconnectFresh(record)
    },
    /**
     * Escape from any bricked state (unreachable, or connecting-and-
     * stuck). Confirms via native Alert because the token is destroyed
     * and the user has to re-scan the QR to pair again. Called from
     * UnreachableHome + the stuck-timer branch of ConnectingHome.
     */
    unpair: () => {
      Alert.alert(
        'Unpair from desktop?',
        "You'll need to scan the QR from your desktop again to reconnect.",
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Unpair',
            style: 'destructive',
            onPress: () => {
              disconnect()
              void clearDevice().finally(() => {
                router.replace('/pair')
              })
            },
          },
        ],
      )
    },
  }
}
