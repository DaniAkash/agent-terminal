import type { SessionView } from '@agent-terminal/core-ui'
import { Pressable, Text, View } from 'react-native'

const OPTIONS: Array<{ value: SessionView; label: string }> = [
  { value: 'workspaces', label: 'Projects' },
  { value: 'recent', label: 'Recent' },
]

/**
 * Segmented Projects / Recent switch, the phone's copy of the
 * sidebar's `SidebarViewToggle`.
 *
 * Each button is self-labelled and carries its own `selected` state,
 * which is what a screen reader needs; a surrounding group role would
 * only repeat what the names already say.
 */
export function SwitcherViewToggle({
  view,
  onChange,
}: {
  view: SessionView
  onChange: (view: SessionView) => void
}) {
  return (
    <View className="border-border bg-selected h-8 flex-row gap-0.5 rounded-sm border p-0.5">
      {OPTIONS.map((opt) => {
        const active = view === opt.value
        return (
          <Pressable
            key={opt.value}
            onPress={() => onChange(opt.value)}
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
            // The track is 32pt; the slack above and below brings each
            // segment to the 44pt minimum target.
            hitSlop={{ top: 6, bottom: 6 }}
            className={`flex-1 items-center justify-center rounded-xs px-2 ${
              active ? 'bg-surface-0 shadow-sm' : ''
            }`}
          >
            <Text
              className={`text-label font-medium ${
                active ? 'text-fg-1' : 'text-fg-2'
              }`}
            >
              {opt.label}
            </Text>
          </Pressable>
        )
      })}
    </View>
  )
}
