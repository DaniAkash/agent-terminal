import { Link, useRouter } from 'expo-router'
import { useEffect, useState } from 'react'
import { ActivityIndicator, Pressable, Text, View } from 'react-native'
import { Button } from '@/components/ui/Button'
import { Icon } from '@/components/ui/Icon'
import { useHomeData } from './home.data'

/**
 * How long we wait on ConnectingHome before showing the escape-hatch
 * "Stuck? Unpair" link. Shorter than autoConnect's worst-case ladder
 * timeout (~10 s across four rungs), so the user always sees the link
 * before the state naturally transitions to `unreachable`. If the
 * ladder resolves before this fires, the ConnectingHome unmounts and
 * the timer is cleared.
 */
const STUCK_CONNECTING_MS = 10_000

export function HomeScreen() {
  const data = useHomeData()
  switch (data.kind) {
    case 'unpaired':
      return <UnpairedHome />
    case 'connecting':
      return <ConnectingHome hint={data.hint} onUnpair={data.unpair} />
    case 'unreachable':
      return (
        <UnreachableHome
          hint={data.hint}
          lastError={data.session.lastError}
          onRetry={data.retry}
          onUnpair={data.unpair}
        />
      )
    case 'connected':
      return <PairedHome {...data} />
  }
}

function UnpairedHome() {
  return (
    <View className="bg-surface-0 flex-1 items-center justify-center gap-6 p-6">
      <View className="items-center gap-2">
        <Text className="text-fg-1 text-display font-semibold">
          Agent Terminal
        </Text>
        <Text className="text-fg-2 text-body text-center">
          Pair with a desktop to view and drive its tabs from here.
        </Text>
      </View>
      <View className="w-full gap-3">
        <Link href="/pair" asChild>
          <Pressable className="bg-primary items-center rounded-sm px-6 py-3">
            <Text className="text-primary-foreground text-body font-medium">
              Scan QR to pair
            </Text>
          </Pressable>
        </Link>
        {/* Manual token flow is a dev-only escape hatch for simulator
            runs where the camera + QR path is impractical. `__DEV__`
            is Metro's build-time constant: true in dev bundles,
            statically false in production so the branch dead-code-
            eliminates from the shipped bundle. */}
        {__DEV__ && (
          <Link href="/connect" asChild>
            <Pressable className="border-border items-center rounded-sm border px-6 py-3">
              <Text className="text-fg-1 text-body font-medium">
                Use manual token (dev only)
              </Text>
            </Pressable>
          </Link>
        )}
      </View>
    </View>
  )
}

function ConnectingHome({
  hint,
  onUnpair,
}: {
  hint: string | null
  onUnpair: () => void
}) {
  const stuck = useStuckTimer(STUCK_CONNECTING_MS)
  return (
    <View className="bg-surface-0 flex-1 items-center justify-center gap-3 p-6">
      <ActivityIndicator size="large" colorClassName="accent-fg-3" />
      <Text className="text-fg-1 text-title text-center font-semibold">
        Connecting to {hint ?? 'desktop'}…
      </Text>
      <Text className="text-fg-2 text-body text-center">
        Looking for the desktop on your local network.
      </Text>
      {stuck && (
        <Button label="Stuck? Unpair" variant="ghost" onPress={onUnpair} />
      )}
    </View>
  )
}

/**
 * Emit `true` after `ms` milliseconds. Timer starts on mount, clears
 * on unmount. Used by ConnectingHome to reveal the escape-hatch
 * Unpair link only after the ladder has had a real chance to complete.
 *
 * useEffect is the right hook here: we're subscribing to a timer, an
 * external system that lives outside React's render cycle.
 */
function useStuckTimer(ms: number): boolean {
  const [stuck, setStuck] = useState(false)
  useEffect(() => {
    const t = setTimeout(() => setStuck(true), ms)
    return () => clearTimeout(t)
  }, [ms])
  return stuck
}

function UnreachableHome({
  hint,
  lastError,
  onRetry,
  onUnpair,
}: {
  hint: string | null
  lastError: string | null
  onRetry: () => void
  onUnpair: () => void
}) {
  return (
    <View className="bg-surface-0 flex-1 items-center justify-center gap-3 p-6">
      {/* The failure colour goes on the icon, not the words, as on the
          desktop: a red sentence reads as an alarm rather than a state. */}
      <View className="flex-row items-center gap-2">
        <Icon name="circle-x" size={16} tone="error" />
        <Text className="text-fg-1 text-title font-semibold">
          Can't reach {hint ?? 'desktop'}
        </Text>
      </View>
      <Text className="text-fg-2 text-body text-center">
        {lastError ??
          'Check that the desktop app is running and both devices are on the same Wi-Fi.'}
      </Text>
      <View className="mt-2 w-full max-w-88 gap-2">
        <Button label="Retry" onPress={onRetry} />
        <Button
          label="Unpair from desktop"
          variant="ghost"
          onPress={onUnpair}
        />
      </View>
    </View>
  )
}

type PairedHomeProps = ReturnType<typeof useHomeData>

function PairedHome({
  hint,
  projectCount,
  tabCount,
  disconnect,
}: PairedHomeProps) {
  const router = useRouter()
  return (
    <View className="bg-surface-0 flex-1 gap-6 p-6">
      <View className="gap-1">
        <Text className="text-fg-3 text-caption">Connected to</Text>
        {/* The desktop's name, not this phone's. `session.deviceName` is
            the name the phone sent at pairing so the desktop could mint a
            token, which makes it the wrong end of the connection to show
            here. The connecting and unreachable states above already use
            `hint`; this is the one that did not. */}
        <Text className="text-fg-1 text-display font-semibold">
          {hint ?? 'your desktop'}
        </Text>
      </View>
      <View className="flex-row gap-3">
        <StatTile label="Projects" value={projectCount} />
        <StatTile label="Tabs" value={tabCount} />
      </View>
      <View className="gap-2">
        <Button
          label="Browse projects"
          onPress={() => router.push('/switcher')}
        />
        <Button label="Disconnect" variant="outline" onPress={disconnect} />
      </View>
    </View>
  )
}

function StatTile({ label, value }: { label: string; value: number }) {
  return (
    <View className="border-border bg-surface-0 flex-1 rounded-md border p-4">
      <Text className="text-fg-3 text-caption">{label}</Text>
      <Text className="text-fg-1 text-display font-semibold tabular-nums">
        {value}
      </Text>
    </View>
  )
}
