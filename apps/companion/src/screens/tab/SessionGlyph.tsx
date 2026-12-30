import {
  type AgentArt,
  LAYOUT,
  MOTION,
  markInk,
  type ProgramArt,
  type TabVisual,
} from '@agent-terminal/core-ui'
import type { ReactNode } from 'react'
import { View } from 'react-native'
import Animated, { useReducedMotion } from 'react-native-reanimated'
import Svg, { Circle, Path } from 'react-native-svg'
import { ProgramTile } from '@/components/ProgramTile'
import { Icon } from '@/components/ui/Icon'
import { usePalette, useScheme } from '@/modules/theme/theme.hooks'
import { dotClass } from './tab-status.helpers'

/**
 * The same icon the desktop sidebar draws, in React Native.
 *
 * Every decision arrives in `visual`, made by the shared package the
 * desktop also calls, so this file only turns a decision into elements.
 * The desktop's two keyframes (pulse-ring and agent-breathe) run as
 * reanimated CSS animations with the same timing, and stop under the OS
 * reduce-motion setting as the desktop's do. Two things do not survive
 * the platform change and are not faked: the completed badge's ring
 * becomes a border, and the in-progress drop-shadow glow is dropped
 * because React Native has no filter. The pulsing ring already says
 * "something is happening", so the glow was carrying no signal of its
 * own.
 */
export function SessionGlyph({
  visual,
  program = null,
  size = 14,
  connected = true,
}: {
  visual: TabVisual
  /** A program drawn in place of the shell's dot, as the desktop does. */
  program?: ProgramArt | null | undefined
  size?: number
  /**
   * False while the socket is down, which outranks whatever the agent
   * was last seen doing: a lit green dot over a dead connection is a lie.
   */
  connected?: boolean
}) {
  // A dead socket says nothing about what the agent is doing now, so the
  // dot reports the connection instead of the last thing it heard.
  if (!connected) {
    return <View className="bg-status-error h-1.5 w-1.5 rounded-full" />
  }
  if (visual.kind === 'shell') {
    return <ShellGlyph visual={visual} program={program} size={size} />
  }
  // An agent this build has no artwork for: a newer desktop naming an
  // agent this one has never heard of, or a program reporting its own
  // status. The desktop draws the same thing for the same case.
  if (!visual.art) return <ArtlessAgent visual={visual} size={size} />
  return <AgentMark visual={visual} art={visual.art} size={size} />
}

/** A shell tab: the program it is running, or its dot. */
function ShellGlyph({
  visual,
  program,
  size,
}: {
  visual: TabVisual
  program: ProgramArt | null
  size: number
}) {
  if (program) return <ProgramTile art={program} size={size} />
  return <ShellDot visual={visual} />
}

/** A reporting program's own icon, or the stand-in for an unknown agent. */
function ArtlessAgent({
  visual,
  size,
}: {
  visual: Extract<TabVisual, { kind: 'agent' }>
  size: number
}) {
  if (visual.program) {
    return (
      <ReportingProgram visual={visual} program={visual.program} size={size} />
    )
  }
  return <UnknownAgentMark size={size} />
}

/** The brand mark, with whatever badge the turn state calls for. */
function AgentMark({
  visual,
  art,
  size,
}: {
  visual: Extract<TabVisual, { kind: 'agent' }>
  // Passed in rather than read back off `visual`, because the caller's
  // null check does not survive into this component's own type.
  art: AgentArt
  size: number
}) {
  const scheme = useScheme()
  // A pale brand colour switches to its light ink, as on the desktop.
  const color = markInk(art.brand, scheme)
  const { viewBox, fillRule, paths } = art.mark
  const badge = Math.max(LAYOUT.cornerBadgeMin, Math.round(size * 0.46))
  const markSize = markSizeFor(visual.state, size)

  return (
    <View
      style={{ width: size, height: size }}
      className="items-center justify-center"
    >
      {visual.pulses && <PulseRing color={color} />}
      <View style={{ opacity: visual.dimmed ? 0.45 : 1 }}>
        <Svg width={markSize} height={markSize} viewBox={viewBox}>
          {paths.map((d) => (
            <Path key={d} d={d} fill={color} fillRule={fillRule ?? 'nonzero'} />
          ))}
        </Svg>
      </View>
      <StateBadge state={visual.state} size={badge} />
    </View>
  )
}

/**
 * The mark shrinks when a corner badge needs room, matching the desktop,
 * which scales it by the same factor for the same two states.
 */
function markSizeFor(
  state: Extract<TabVisual, { kind: 'agent' }>['state'],
  size: number,
): number {
  const hasBadge =
    state === 'completed' || state === 'awaiting' || state === 'error'
  return hasBadge ? Math.round(size * 0.82) : size
}

/** The corner badge a turn state calls for, if any. */
function StateBadge({
  state,
  size,
}: {
  state: Extract<TabVisual, { kind: 'agent' }>['state']
  size: number
}) {
  if (state === 'completed') return <CompletedBadge size={size} />
  if (state === 'awaiting') return <AwaitingBadge size={size} />
  if (state === 'error') return <ErrorBadge size={size} />
  return null
}

/**
 * A program that reports its own status without being a known agent: its
 * own icon, with the badge its state calls for, as on the desktop.
 */
function ReportingProgram({
  visual,
  program,
  size,
}: {
  visual: Extract<TabVisual, { kind: 'agent' }>
  program: ProgramArt
  size: number
}) {
  const palette = usePalette()
  const badge = Math.max(LAYOUT.cornerBadgeMin, Math.round(size * 0.46))
  return (
    <View
      style={{ width: size, height: size }}
      className="items-center justify-center"
    >
      {visual.pulses && <PulseRing color={palette.fg2} />}
      <View style={{ opacity: visual.dimmed ? 0.45 : 1 }}>
        <ProgramTile art={program} size={markSizeFor(visual.state, size)} />
      </View>
      <StateBadge state={visual.state} size={badge} />
    </View>
  )
}

/** Stand-in for an agent whose brand this build does not carry. */
function UnknownAgentMark({ size }: { size: number }) {
  return (
    <View
      style={{ width: size, height: size }}
      className="items-center justify-center"
    >
      <Icon
        name="sparkles"
        size={Math.max(8, Math.round(size * 0.8))}
        tone="fg2"
      />
    </View>
  )
}

/** A shell tab's dot: pulsing while a command runs, still otherwise. */
function ShellDot({ visual }: { visual: TabVisual }) {
  if (visual.pulses) return <RunningDot />
  return <View className={`h-1.5 w-1.5 rounded-full ${dotClass(visual)}`} />
}

/** The desktop's running dot: a 4px core inside a pulsing 6px halo. */
function RunningDot() {
  const pulse = usePulseRing()
  return (
    <View className="relative h-1.5 w-1.5">
      <Animated.View
        className="bg-status-running absolute inset-0 rounded-full"
        style={[{ opacity: 0.3 }, pulse]}
      />
      <View className="bg-status-running absolute inset-px rounded-full" />
    </View>
  )
}

function PulseRing({ color }: { color: string }) {
  const pulse = usePulseRing()
  return (
    <Animated.View
      pointerEvents="none"
      style={[
        {
          position: 'absolute',
          inset: -3,
          borderRadius: 999,
          borderWidth: 1,
          borderColor: color,
          opacity: 0.4,
        },
        pulse,
      ]}
    />
  )
}

/**
 * The filled circle a terminal state's mark sits in, bottom-right.
 *
 * Both terminal states share it, so they share one definition: a turn
 * that finished belongs in the same corner at the same size whichever
 * way it finished, and two copies of that geometry is two chances for
 * one of them to drift.
 */
function CornerBadge({
  tint,
  size,
  children,
}: {
  /** Uniwind background class, which is what makes the badge theme-aware. */
  tint: string
  size: number
  children: ReactNode
}) {
  return (
    <View
      className={`border-surface-0 absolute items-center justify-center rounded-full ${tint}`}
      style={{
        right: -Math.round(size * 0.15),
        bottom: -Math.round(size * 0.15),
        width: size,
        height: size,
        borderRadius: size,
        // The desktop pins this ring with a box-shadow, which React
        // Native has no equivalent for. A border does the same job.
        borderWidth: 1.5,
      }}
    >
      <Svg width={size * 0.65} height={size * 0.65} viewBox="0 0 24 24">
        {children}
      </Svg>
    </View>
  )
}

/** Green circle with a tick. */
function CompletedBadge({ size }: { size: number }) {
  const palette = usePalette()
  return (
    <CornerBadge tint="bg-status-done" size={size}>
      <Path
        d="M20 6 9 17l-5-5"
        stroke={palette.surface0}
        strokeWidth={3.5}
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
      />
    </CornerBadge>
  )
}

/**
 * Red circle with an exclamation.
 *
 * Static where `awaiting` breathes: an error is not waiting on you.
 */
function ErrorBadge({ size }: { size: number }) {
  const palette = usePalette()
  return (
    <CornerBadge tint="bg-status-error" size={size}>
      <Path
        d="M12 6.5v7"
        stroke={palette.surface0}
        strokeWidth={3.5}
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
      />
      {/* Zero-length, so the round cap draws a dot at the bar's own
          stroke weight rather than mixing in a filled circle. */}
      <Path
        d="M12 17.6h.01"
        stroke={palette.surface0}
        strokeWidth={3.5}
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
      />
    </CornerBadge>
  )
}

/** Amber chat bubble, top-right, breathing. */
function AwaitingBadge({ size }: { size: number }) {
  const breathe = useBreathe()
  const palette = usePalette()
  return (
    <Animated.View
      style={[
        {
          position: 'absolute',
          right: -Math.round(size * 0.2),
          top: -Math.round(size * 0.2),
        },
        breathe,
      ]}
    >
      <Svg width={size} height={size} viewBox="0 0 24 24">
        <Path
          d="M3.2 4.5 A 1.8 1.8 0 0 1 5 2.7 h 14 A 1.8 1.8 0 0 1 20.8 4.5 v 10 A 1.8 1.8 0 0 1 19 16.3 H 10.3 l -4.6 3.8 a 0.5 0.5 0 0 1 -0.8 -0.4 v -3.4 H 5 A 1.8 1.8 0 0 1 3.2 14.5 z"
          fill={palette.awaiting}
        />
        <Circle cx={8} cy={9.5} r={1.3} fill={palette.surface0} />
        <Circle cx={12} cy={9.5} r={1.3} fill={palette.surface0} />
        <Circle cx={16} cy={9.5} r={1.3} fill={palette.surface0} />
      </Svg>
    </Animated.View>
  )
}

/**
 * The desktop's pulse-ring keyframes: grow to 2.2 times while fading out,
 * every 1.6s, eased out. Nothing at all under reduce motion.
 */
function usePulseRing() {
  const reduceMotion = useReducedMotion()
  if (reduceMotion) return undefined
  return {
    animationName: {
      from: { transform: [{ scale: 1 }], opacity: 0.3 },
      to: { transform: [{ scale: 2.2 }], opacity: 0 },
    },
    animationDuration: MOTION.pulseRing,
    animationIterationCount: 'infinite',
    animationTimingFunction: 'ease-out',
  } as const
}

/** The desktop's agent-breathe keyframes, every 1.8s, eased in and out. */
function useBreathe() {
  const reduceMotion = useReducedMotion()
  if (reduceMotion) return undefined
  return {
    animationName: {
      '0%': { transform: [{ scale: 1 }], opacity: 1 },
      '50%': { transform: [{ scale: 1.12 }], opacity: 0.82 },
      '100%': { transform: [{ scale: 1 }], opacity: 1 },
    },
    animationDuration: MOTION.breathe,
    animationIterationCount: 'infinite',
    animationTimingFunction: 'ease-in-out',
  } as const
}
