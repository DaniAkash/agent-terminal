import type { ProgramArt, TabVisual } from '@agent-terminal/core-ui'
import { Pressable, Text, View } from 'react-native'
import { Icon } from '@/components/ui/Icon'
import { agentName } from '@/screens/switcher/switcher.helpers'
import { DangerBadge } from './DangerBadge'
import { SessionGlyph } from './SessionGlyph'

interface ActiveTabBarProps {
  label: string
  projectName: string
  visual: TabVisual
  /** The program drawn in place of the shell's dot, if any. */
  program: ProgramArt | null
  /** False while the socket is down, which outranks whatever the agent was
   *  last seen doing: a lit green dot over a dead connection is a lie. */
  connected: boolean
  /** The status bar inset above the bar, which the bar paints and owns. */
  insetTop: number
  onPress: () => void
}

/**
 * The one piece of permanent chrome above the terminal: which session you
 * are in and what it is doing, the same two facts the desktop tab chip
 * shows, and now the same icon for them. Kept to a single short row
 * because every point it takes is a point of scrollback the terminal does
 * not get.
 *
 * The whole row is the switcher affordance, so reaching the session list
 * never costs a precise tap on a small control.
 */
export function ActiveTabBar({
  label,
  projectName,
  visual,
  program,
  connected,
  insetTop,
  onPress,
}: ActiveTabBarProps) {
  const agent = agentName(visual)

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel(
        label,
        projectName,
        visual,
        connected,
        agent,
      )}
      // iOS keeps taps in the status bar strip for itself, so the 28pt row
      // reaches the 44pt minimum through slack below it instead.
      hitSlop={{ bottom: 16 }}
      style={{ paddingTop: insetTop }}
      className="border-border bg-surface-1 active:bg-pressed border-b"
    >
      <View className="h-7 flex-row items-center gap-2 px-4">
        <View className="h-4 w-4 items-center justify-center">
          <SessionGlyph
            visual={visual}
            program={program}
            size={14}
            connected={connected}
          />
        </View>
        <Text
          numberOfLines={1}
          maxFontSizeMultiplier={1.3}
          className="text-fg-1 text-mono-label font-mono font-medium"
        >
          {label}
        </Text>
        <Text
          numberOfLines={1}
          maxFontSizeMultiplier={1.3}
          className="text-fg-3 text-caption flex-1"
        >
          {projectName}
        </Text>
        {visual.showDanger && <DangerBadge />}
        <Icon name="chevron-up" size={12} tone="fg3" />
      </View>
    </Pressable>
  )
}

/**
 * Spoken form of everything the row shows, including the badges, which a
 * screen reader cannot get from an emoji or a coloured circle.
 */
function accessibilityLabel(
  label: string,
  projectName: string,
  visual: TabVisual,
  connected: boolean,
  agent: string | null,
): string {
  const state = connected ? visual.label : 'offline'
  const who = agent ? `${agent}, ` : ''
  const danger = visual.showDanger ? ', started with all permissions' : ''
  return `${label}, ${who}${state}${danger}, in ${projectName}. Opens the session list.`
}
