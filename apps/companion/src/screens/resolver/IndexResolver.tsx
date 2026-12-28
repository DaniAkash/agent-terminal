import { useStore } from '@nanostores/react'
import { Redirect } from 'expo-router'
import { ActivityIndicator, View } from 'react-native'
import { $push, takePendingRoute } from '@/modules/push'
import { handlePushData } from '@/modules/push/push.routing'
import { $activeDevice } from '@/modules/stores/$devices'
import { $lastSession } from '@/modules/stores/$lastSession'
import { $session } from '@/modules/stores/$session'
import { landingInput, resolveLanding } from './resolver.helpers'

/**
 * Picks where a cold start lands, so the app reopens in the session you
 * left instead of on a list. Shows a spinner rather than redirecting
 * while the stores are still settling: deciding on the first render would
 * always land before the socket is up.
 */
export function IndexResolver() {
  const device = useStore($activeDevice)
  const push = useStore($push)
  const session = useStore($session)
  const lastSessions = useStore($lastSession)

  // A notification tap that launched the app resolves before
  // SecureStore has hydrated the device store, so it was parked rather
  // than dropped. Replaying it outranks the remembered last session:
  // the user just asked for a specific terminal.
  if (device.loaded && push.pendingRoute) {
    replayPendingRoute()
    return <Spinner />
  }

  const target = resolveLanding(landingInput(device, session, lastSessions))
  if (!target) return <Spinner />
  return <Redirect href={target} />
}

function replayPendingRoute(): void {
  const pending = takePendingRoute()
  if (pending) void handlePushData(pending)
}

function Spinner() {
  return (
    <View className="bg-surface-0 flex-1 items-center justify-center">
      <ActivityIndicator colorClassName="accent-fg-3" />
    </View>
  )
}
