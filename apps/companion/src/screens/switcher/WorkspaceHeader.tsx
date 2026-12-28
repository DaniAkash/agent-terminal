import type { WorkspaceGroup } from '@agent-terminal/core-ui'
import { Pressable, Text, View } from 'react-native'
import { DisclosureChevron } from '@/components/ui/DisclosureChevron'
import { Icon } from '@/components/ui/Icon'

/**
 * A workspace row in the Workspaces view: fold control, name, and a way
 * to start a session in it, the same three things the sidebar's project
 * row carries.
 *
 * The desktop's 1-9 badge is deliberately not here. It labels the Cmd+N
 * shortcut, and a phone has no such shortcut, so the number would be a
 * digit that looks like it means something and does not.
 */
export function WorkspaceHeader({
  group,
  collapsed,
  onToggle,
  onNewSession,
}: {
  group: WorkspaceGroup
  collapsed: boolean
  onToggle: () => void
  onNewSession: () => void
}) {
  const current = group.sessions.some((session) => session.isCurrent)
  return (
    <View className="min-h-11 flex-row items-center pt-2">
      <Pressable
        onPress={onToggle}
        accessibilityRole="button"
        accessibilityState={{ expanded: !collapsed }}
        accessibilityLabel={headerLabel(group)}
        className="active:bg-pressed min-h-11 flex-1 flex-row items-center gap-2 self-stretch rounded-sm pl-1"
      >
        <DisclosureChevron open={!collapsed} />
        <Text
          numberOfLines={1}
          className={`text-label flex-1 font-medium ${
            current ? 'text-fg-1' : 'text-fg-2'
          }`}
        >
          {group.projectName}
        </Text>
      </Pressable>
      <Pressable
        onPress={onNewSession}
        accessibilityRole="button"
        accessibilityLabel={`New session in ${group.projectName}`}
        className="active:bg-pressed min-h-11 w-11 items-center justify-center self-stretch rounded-sm"
      >
        <Icon name="plus" size={14} />
      </Pressable>
    </View>
  )
}

/** The header spoken in full, with its session count. */
function headerLabel(group: WorkspaceGroup): string {
  const count = group.sessions.length
  const plural = count === 1 ? '' : 's'
  return `${group.projectName}, ${count} session${plural}`
}
