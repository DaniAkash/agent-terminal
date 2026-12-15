import {
  type AgentChildReport,
  childLabel,
  childStatus,
  childVisual,
  type SessionNode,
} from '@agent-terminal/core-ui'
import { Pressable, Text, View } from 'react-native'
import { Icon } from '@/components/ui/Icon'
import { DangerBadge } from '@/screens/tab/DangerBadge'
import { SessionGlyph } from '@/screens/tab/SessionGlyph'
import { relativeAge, rowSpokenLabel } from './switcher.helpers'
import type { RowVariant } from './switcher.list'

interface SwitcherRowProps {
  node: SessionNode
  now: number
  variant: RowVariant
  onPress: () => void
  /** The session's detail, which is where the gesture is reaching. */
  onLongPress: () => void
  /** The menu, on a control that can be found by looking. */
  onMenu: () => void
}

/**
 * Two sibling pressables in a plain container rather than one nested in
 * the other: a pressable inside an accessible pressable is absorbed into
 * the parent's accessibility element, which leaves the options control
 * unreachable by screen reader however it is labelled.
 */
export function SwitcherRowItem({
  node,
  now,
  variant,
  onPress,
  onLongPress,
  onMenu,
}: SwitcherRowProps) {
  const { standalone, age, pinned } = rowShape(node, variant, now)

  return (
    <View
      className={`flex-row items-center rounded-lg ${
        node.isCurrent ? 'bg-accent-soft' : ''
      }`}
    >
      <Pressable
        onPress={onPress}
        onLongPress={onLongPress}
        delayLongPress={350}
        accessibilityRole="button"
        accessibilityLabel={rowSpokenLabel(node, age, pinned)}
        className={`flex-1 flex-row items-center gap-3 rounded-lg pr-2 ${
          standalone ? 'py-3 pl-3' : 'py-2.5 pl-6'
        }`}
      >
        <RowBody
          node={node}
          standalone={standalone}
          age={age}
          pinned={pinned}
        />
      </Pressable>
      {/* A visible way into the workspace and the session details. A
          gesture with no affordance is not an entry point: it cannot be
          found by looking, so the menu lives on something that can. */}
      <Pressable
        onPress={onMenu}
        accessibilityRole="button"
        accessibilityLabel={`Options for ${node.label}`}
        hitSlop={{ top: 10, bottom: 10, left: 6, right: 10 }}
        className="rounded-lg py-3 pr-3 pl-1 active:opacity-60"
      >
        <Icon name="ellipsis-vertical" size={16} />
      </Pressable>
    </View>
  )
}

/**
 * One subagent, under the session that launched it.
 *
 * Indented by padding rather than by a nested container, exactly as a
 * tree row already is, so the flattened list stays flat. Tapping it opens
 * the session: a subagent is not somewhere you can navigate to, and a row
 * that looks like the others and does nothing reads as broken.
 */
export function SwitcherChildRowItem({
  parent,
  child,
  now,
  onPress,
}: {
  parent: SessionNode
  child: AgentChildReport
  now: number
  onPress: () => void
}) {
  if (parent.visual.kind !== 'agent') return null
  const label = childLabel(child)
  const status = childStatus(child, relativeAge(child.updatedAt, now))

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${label}, ${status}, under ${parent.label}`}
      className="flex-row items-center gap-3 rounded-lg py-2 pr-2 pl-9 active:opacity-60"
    >
      <View className="h-3.5 w-3.5 items-center justify-center">
        <SessionGlyph visual={childVisual(parent.visual, child)} size={11} />
      </View>
      <View className="flex-1">
        <Text numberOfLines={1} className="text-foreground text-xs">
          {label}
        </Text>
        <Text numberOfLines={1} className="text-muted-foreground text-[11px]">
          {status}
        </Text>
      </View>
    </Pressable>
  )
}

/** Glyph, name, and the trailing badges. */
function RowBody({
  node,
  standalone,
  age,
  pinned,
}: {
  node: SessionNode
  standalone: boolean
  age: string
  pinned: boolean
}) {
  return (
    <>
      <View className="h-4 w-4 items-center justify-center">
        <SessionGlyph visual={node.visual} size={14} />
      </View>
      <View className="flex-1">
        <Text numberOfLines={1} className="text-foreground text-sm font-medium">
          {node.label}
        </Text>
        {standalone && (
          <Text numberOfLines={1} className="text-muted-foreground text-xs">
            {node.projectName}
          </Text>
        )}
      </View>
      <RowTrailing pinned={pinned} danger={node.visual.showDanger} age={age} />
    </>
  )
}

/**
 * The badges and age that sit at the end of a row.
 *
 * The pin only shows in the Workspaces view: in Recent the order is
 * recency, so a pin there would describe a rule that view does not use.
 */
function RowTrailing({
  pinned,
  danger,
  age,
}: {
  pinned: boolean
  danger: boolean
  age: string
}) {
  return (
    <>
      {pinned && <Icon name="pin" size={11} />}
      {danger && <DangerBadge />}
      {age !== '' && (
        <Text className="text-muted-foreground text-xs tabular-nums">
          {age}
        </Text>
      )}
    </>
  )
}

/**
 * The three things about a row that depend on which view it is in.
 *
 * Together rather than one at a time, because they are one decision: a
 * row in the Workspaces view sits under a header that already names the
 * workspace and orders by pin, so it shows the pin and no age, and a row
 * in Recent is the reverse.
 */
function rowShape(
  node: SessionNode,
  variant: RowVariant,
  now: number,
): { standalone: boolean; age: string; pinned: boolean } {
  const standalone = variant === 'recent'
  return {
    standalone,
    age: standalone ? relativeAge(node.lastActiveAt, now) : '',
    pinned: node.pinned && !standalone,
  }
}
