import {
  type AgentBrand,
  type AgentGlyphState,
  type AgentVisual,
  markInk,
} from '@agent-terminal/core-ui'
import { Sparkles } from 'lucide-react'
import type { CSSProperties } from 'react'
import {
  AwaitingBadge,
  CompletedBadge,
  ErrorBadge,
} from '@/components/AgentBadges'
import { AgentMarkSvg } from '@/components/AgentMarkSvg'
import { ProgramStatusGlyph } from '@/components/ProgramStatusGlyph'
import { cn } from '@/lib/utils'

/* ---------------------------------------------------------------------------
 * Fallback for an agent this build has no brand entry for.
 * -------------------------------------------------------------------------*/

function SparkleFallback({
  visual,
  size,
  monochrome,
}: {
  visual: AgentVisual
  size: number
  monochrome: boolean
}) {
  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        width: size,
        height: size,
        flexShrink: 0,
        color: monochrome ? 'var(--foreground)' : 'var(--fg-2)',
        opacity: visual.dimmed ? 0.5 : 0.9,
      }}
      aria-hidden="true"
    >
      <Sparkles size={Math.max(8, Math.round(size * 0.8))} />
    </span>
  )
}

/* ---------------------------------------------------------------------------
 * AgentGlyph — brand mark plus state badge.
 *
 * Every decision here arrives in `visual`, derived by the shared package
 * so the companion reaches the same one from the same session. This file
 * only turns those decisions into DOM.
 *
 *   idle        → dim desaturated mark, no badge
 *   in-progress → full-opacity mark + pulsing brand-tinted ring
 *   completed   → mark scaled down + green check badge (bottom-right)
 *   awaiting    → mark scaled down + amber chat-bubble badge (top-right)
 *   error       → mark scaled down + red exclamation badge (bottom-right)
 * -------------------------------------------------------------------------*/

export function AgentGlyph({
  visual,
  size = 16,
  monochrome = false,
}: {
  visual: AgentVisual
  size?: number
  /**
   * Draw the mark in the foreground colour instead of the agent's brand
   * colour, for a surface that lists providers as a set rather than
   * identifying one session.
   */
  monochrome?: boolean
}) {
  if (!visual.art) {
    if (visual.program && !monochrome) {
      return (
        <ProgramStatusGlyph
          visual={visual}
          program={visual.program}
          size={size}
        />
      )
    }
    return (
      <SparkleFallback visual={visual} size={size} monochrome={monochrome} />
    )
  }

  const { brand } = visual.art
  const state = visual.state
  // Both inks go down as custom properties so the theme switch stays in CSS.
  const inks = {
    '--agent-ink-light': markInk(brand, 'light'),
    '--agent-ink-dark': markInk(brand, 'dark'),
    '--agent-glow': brand.glow,
  } as CSSProperties
  // Shrink the mark slightly when a corner badge needs room
  const hasBadge =
    state === 'completed' || state === 'awaiting' || state === 'error'
  const badgeSize = Math.max(8, Math.round(size * 0.46))

  return (
    <span
      style={{
        ...inks,
        position: 'relative',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        width: size,
        height: size,
        flexShrink: 0,
      }}
    >
      {visual.pulses && (
        <span
          className="animate-[pulse-ring_1.6s_ease-out_infinite] border border-(--agent-ink-light) motion-reduce:animate-none dark:border-(--agent-ink-dark)"
          style={{
            position: 'absolute',
            inset: -3,
            borderRadius: '50%',
            opacity: 0.4,
            pointerEvents: 'none',
          }}
        />
      )}

      <span
        className={cn(
          monochrome
            ? 'text-foreground'
            : 'text-(--agent-ink-light) dark:text-(--agent-ink-dark)',
          markGlowClass(state, brand),
        )}
        style={{
          opacity: visual.dimmed ? 0.45 : 1,
          filter: markFilter(state, brand),
          transform: `scale(${hasBadge ? 0.82 : 1})`,
          transformOrigin: hasBadge ? '30% 30%' : '50% 50%',
          transition: 'opacity 180ms, filter 220ms, transform 220ms',
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <AgentMarkSvg mark={visual.art.mark} size={size} />
      </span>

      {state === 'completed' && <CompletedBadge size={badgeSize} />}
      {state === 'awaiting' && <AwaitingBadge size={badgeSize} />}
      {state === 'error' && <ErrorBadge size={badgeSize} />}
    </span>
  )
}

/**
 * A pale mark's glow is a near-white halo on the light theme, so such a
 * mark glows on dark only, through `markGlowClass`; its light ink and ring
 * carry the state on light. Every other mark glows inline on both themes.
 */
function markFilter(state: AgentGlyphState, brand: AgentBrand) {
  if (state === 'idle') return 'saturate(0.6)'
  if (state !== 'in-progress') return 'none'
  return brand.inkOnLight === undefined
    ? `drop-shadow(0 0 5px ${brand.glow})`
    : undefined
}

function markGlowClass(state: AgentGlyphState, brand: AgentBrand) {
  return state === 'in-progress' && brand.inkOnLight !== undefined
    ? 'dark:[filter:drop-shadow(0_0_5px_var(--agent-glow))]'
    : undefined
}
