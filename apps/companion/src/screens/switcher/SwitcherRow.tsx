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
  const { standalone, age } = rowShape(node, variant, now)

  return (
    <View
      className={`relative min-h-11 flex-row items-center rounded-sm ${
        node.isCurrent ? 'bg-selected' : ''
      }`}
    >
      {node.isCurrent && (
        <View className="bg-primary absolute top-1.5 bottom-1.5 left-0 w-0.5 rounded-xs" />
      )}
      <Pressable
        onPress={onPress}
        onLongPress={onLongPress}
        delayLongPress={350}
        accessibilityRole="button"
        accessibilityLabel={rowSpokenLabel(node, age)}
        className={`active:bg-pressed min-h-11 flex-1 flex-row items-center gap-2 self-stretch rounded-sm pr-2 ${
          standalone ? 'py-1.5 pl-3' : 'py-1.5 pl-6'
        }`}
      >
        <RowBody
          node={node}
          standalone={standalone}
          age={age}
          current={node.isCurrent}
        />
      </Pressable>
      {/* A visible way into the workspace and the session details. A
          gesture with no affordance is not an entry point: it cannot be
          found by looking, so the menu lives on something that can. */}
      <Pressable
        onPress={onMenu}
        accessibilityRole="button"
        accessibilityLabel={`Options for ${node.label}`}
        className="active:bg-pressed min-h-11 w-11 items-center justify-center self-stretch rounded-sm"
      >
        <Icon name="ellipsis-vertical" size={14} tone="fg3" />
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
      className="active:bg-pressed min-h-11 flex-row items-center gap-2 rounded-sm py-1.5 pr-2 pl-12"
    >
      <View className="h-3.5 w-3.5 items-center justify-center">
        <SessionGlyph visual={childVisual(parent.visual, child)} size={11} />
      </View>
      <View className="flex-1">
        <Text
          numberOfLines={1}
          className="text-fg-2 text-mono-caption font-mono"
        >
          {label}
        </Text>
        <Text numberOfLines={1} className="text-fg-3 text-caption">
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
  current,
}: {
  node: SessionNode
  standalone: boolean
  age: string
  current: boolean
}) {
  return (
    <>
      <View className="h-4 w-4 items-center justify-center">
        <SessionGlyph visual={node.visual} program={node.program} size={14} />
      </View>
      <View className="flex-1">
        <Text
          numberOfLines={1}
          className={`text-mono-label font-mono ${
            current ? 'text-fg-1 font-medium' : 'text-fg-2'
          }`}
        >
          {node.label}
        </Text>
        {standalone && (
          <Text numberOfLines={1} className="text-fg-3 text-caption">
            {node.projectName}
          </Text>
        )}
      </View>
      <RowTrailing danger={node.visual.showDanger} age={age} />
    </>
  )
}

/** The badges and age that sit at the end of a row. */
function RowTrailing({ danger, age }: { danger: boolean; age: string }) {
  return (
    <>
      {danger && <DangerBadge />}
      {age !== '' && (
        <Text className="text-fg-3 text-mono-caption font-mono tabular-nums">
          {age}
        </Text>
      )}
    </>
  )
}

/**
 * The things about a row that depend on which view it is in.
 *
 * Together rather than one at a time, because they are one decision: a
 * row in the Workspaces view sits under a header that already names the
 * workspace, so it shows no project name and no age, and a row in Recent
 * is the reverse.
 */
function rowShape(
  node: SessionNode,
  variant: RowVariant,
  now: number,
): { standalone: boolean; age: string } {
  const standalone = variant === 'recent'
  return {
    standalone,
    age: standalone ? relativeAge(node.lastActiveAt, now) : '',
  }
}
