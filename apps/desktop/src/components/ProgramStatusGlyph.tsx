import type { AgentVisual, ProgramArt } from '@agent-terminal/core-ui'
import {
  AwaitingBadge,
  CompletedBadge,
  ErrorBadge,
} from '@/components/AgentBadges'
import { ProgramTile } from '@/components/ProgramTile'

/**
 * A program that reports its own status over OSC 7501 without being a
 * known agent: its own icon, wearing the same badges an agent's mark does.
 */
export function ProgramStatusGlyph({
  visual,
  program,
  size,
}: {
  visual: AgentVisual
  program: ProgramArt
  size: number
}) {
  const state = visual.state
  const hasBadge =
    state === 'completed' || state === 'awaiting' || state === 'error'
  const badgeSize = Math.max(8, Math.round(size * 0.46))
  return (
    <span
      className="relative inline-flex shrink-0 items-center justify-center"
      style={{ width: size, height: size }}
    >
      {visual.pulses && (
        <span className="border-fg-2 pointer-events-none absolute -inset-[3px] animate-[pulse-ring_1.6s_ease-out_infinite] rounded-full border opacity-40 motion-reduce:animate-none" />
      )}
      <span
        className="inline-flex"
        style={{
          opacity: visual.dimmed ? 0.45 : 1,
          transform: `scale(${hasBadge ? 0.82 : 1})`,
          transformOrigin: hasBadge ? '30% 30%' : '50% 50%',
          transition: 'opacity 180ms, transform 220ms',
        }}
      >
        <ProgramTile art={program} size={size} />
      </span>
      {state === 'completed' && <CompletedBadge size={badgeSize} />}
      {state === 'awaiting' && <AwaitingBadge size={badgeSize} />}
      {state === 'error' && <ErrorBadge size={badgeSize} />}
    </span>
  )
}
