import { useStore } from '@nanostores/react'
import { useRouter } from 'expo-router'
import { useEffect, useState } from 'react'
import { ActivityIndicator, Pressable, Text, View } from 'react-native'
import { Button } from '@/components/ui/Button'
import { $devices, setActiveDevice } from '@/modules/stores/$devices'
import { $session } from '@/modules/stores/$session'
import { type DesktopRow, desktopRows } from './desktops.helpers'

/**
 * Pick which paired desktop the phone drives.
 *
 * Switching only changes the active record; the socket is moved by the
 * `$activeDevice` subscriber in the wss bootstrap, which tears the old one
 * down before starting the new ladder. The row shows its own progress so a
 * desktop that is asleep fails visibly here rather than silently leaving
 * the app pointed at nothing.
 */
// fallow-ignore-next-line complexity
export function DesktopsSheet() {
  const devices = useStore($devices)
  const session = useStore($session)
  const router = useRouter()
  const [switchingTo, setSwitchingTo] = useState<string | null>(null)

  const rows = desktopRows(devices.byId, devices.activeId)

  async function choose(row: DesktopRow) {
    if (row.isActive) {
      router.back()
      return
    }
    setSwitchingTo(row.deviceId)
    await setActiveDevice(row.deviceId)
  }

  // Once the new desktop is up, the sheet has done its job. useEffect
  // exception: this is a navigation, so it cannot run during render the way
  // a plain store write can. Called from the render body it fires on every
  // render that still satisfies the condition, updating the navigator while
  // React is rendering.
  const settled =
    switchingTo !== null &&
    devices.activeId === switchingTo &&
    session.status === 'connected'
  useEffect(() => {
    if (settled) router.back()
  }, [settled, router])

  return (
    <View collapsable={false} className="bg-surface-raised flex-1">
      <View className="px-4 pt-3 pb-1">
        <Text className="text-fg-1 text-title font-semibold">Desktops</Text>
        <Text className="text-fg-2 text-body">
          Each desktop keeps its own sessions and its own last-opened one.
        </Text>
      </View>

      {rows.length === 0 ? (
        <View className="gap-0.5 px-4 pt-3 pb-1">
          <Text className="text-fg-2 text-body">No desktops paired yet</Text>
          <Text className="text-fg-3 text-caption">
            Pair one to see its tabs here.
          </Text>
        </View>
      ) : (
        <View className="gap-1 p-2">
          {rows.map((row) => (
            <DesktopRowItem
              key={row.deviceId}
              row={row}
              busy={switchingTo === row.deviceId}
              status={row.isActive ? session.status : null}
              onPress={() => void choose(row)}
            />
          ))}
        </View>
      )}

      <View className="mx-4 mt-2">
        <Button
          label="Pair another desktop"
          variant="outline"
          onPress={() => router.replace('/pair')}
        />
      </View>
    </View>
  )
}

interface DesktopRowItemProps {
  row: DesktopRow
  busy: boolean
  status: string | null
  onPress: () => void
}

// Complexity here is branch-per-prop JSX, not logic: the derivation it
// renders lives in tested pure helpers alongside. CRAP is high because
// this repo has no component-test harness, not because the function is
// hard to follow. Follow-up: a render-level test setup would retire this.
// fallow-ignore-next-line complexity
function DesktopRowItem({ row, busy, status, onPress }: DesktopRowItemProps) {
  const failed = status === 'unreachable' || status === 'auth_failed'
  return (
    <Pressable
      onPress={onPress}
      disabled={busy}
      accessibilityRole="button"
      accessibilityLabel={`${row.name}${row.isActive ? ', connected' : ''}. ${row.endpoint}`}
      className={`active:bg-pressed relative min-h-11 flex-row items-center gap-3 rounded-sm px-3 py-2.5 ${
        row.isActive ? 'bg-selected' : ''
      }`}
    >
      {row.isActive && (
        <View className="bg-primary absolute top-1.5 bottom-1.5 left-0 w-0.5 rounded-xs" />
      )}
      <View
        className={`h-1.5 w-1.5 rounded-full ${
          failed
            ? 'bg-status-error'
            : row.isActive
              ? 'bg-status-running'
              : 'bg-status-idle'
        }`}
      />
      <View className="flex-1">
        <Text numberOfLines={1} className="text-fg-1 text-body font-medium">
          {row.name}
        </Text>
        <Text
          numberOfLines={1}
          className={`text-mono-caption font-mono ${row.isActive ? 'text-fg-2' : 'text-fg-3'}`}
        >
          {failed ? "Couldn't be reached" : row.endpoint}
        </Text>
      </View>
      {busy && <ActivityIndicator size="small" colorClassName="accent-fg-3" />}
    </Pressable>
  )
}
