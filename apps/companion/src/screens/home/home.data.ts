import { useStore } from '@nanostores/react'
import { router } from 'expo-router'
import { Alert } from 'react-native'
import { $activeDevice, clearDevice } from '@/modules/stores/$devices'
import { $session } from '@/modules/stores/$session'
import { disconnect, reconnectFresh } from '@/modules/wss/client'

/**
 * Home screen state. Three-way split driven by `$activeDevice` (has a
 * paired record?) + `$session.status` (WSS live?):
 *
 * - `unpaired`: no DeviceRecord in secure-store; show the CTA.
 * - `connecting`: device present but the resolver ladder is still
 *   working (or the client is mid-auth). Show a spinner + hint.
 * - `connected`: WSS is up; show the projects/stats/disconnect UI.
 * - `unreachable`: device present, ladder exhausted or auth failed.
 *   Show retry.
 */
export function useHomeData() {
  const session = useStore($session)
  const device = useStore($activeDevice)
  const record = device.record
  const status = session.status

  const isConnected = status === 'connected'
  const hasDevice = record !== null
  const kind: 'unpaired' | 'connecting' | 'connected' | 'unreachable' = (() => {
    if (!hasDevice) return 'unpaired'
    if (isConnected) return 'connected'
    if (status === 'unreachable' || status === 'auth_failed')
      return 'unreachable'
    return 'connecting'
  })()

  return {
    kind,
    session,
    device,
    hint: record?.deviceHint ?? null,
    projectCount: session.projects.length,
    // Includes sleeping tabs (tabs defined in projects.json but not
    // currently spawned). Matches the desktop sidebar's "defined" count.
    tabCount: session.projects.reduce((n, p) => n + p.tabs.length, 0),
    disconnect,
    /** Kick the resolver ladder again from an "unreachable" state. */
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
