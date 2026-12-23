import {
  type AgentBrand,
  type AgentGlyphState,
  type AgentVisual,
  markInk,
} from '@agent-terminal/core-ui'
import { Sparkles } from 'lucide-react'
import type { CSSProperties } from 'react'
import { AgentMarkSvg } from '@/components/AgentMarkSvg'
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
  if (!visual.art)
    return (
      <SparkleFallback visual={visual} size={size} monochrome={monochrome} />
    )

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

/** Green check, bottom-right. */
function CompletedBadge({ size }: { size: number }) {
  const tick = Math.round(size * 0.65)
  return (
    <span
      style={{
        position: 'absolute',
        right: -Math.round(size * 0.15),
        bottom: -Math.round(size * 0.15),
        width: size,
        height: size,
        borderRadius: size,
        background: 'var(--status-done)',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        boxShadow: '0 0 0 1.5px var(--background)',
        color: 'var(--background)',
      }}
    >
      <svg
        width={tick}
        height={tick}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="3.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        // Inline size pins this against cmdk's descendant-SVG sizing rule,
        // which would otherwise inflate the tick to 16px inside an 8px
        // badge. Same reason as AgentMarkSvg.
        style={{ width: tick, height: tick }}
        aria-hidden="true"
      >
        <path d="M20 6 9 17l-5-5" />
      </svg>
    </span>
  )
}

/**
 * Red exclamation, bottom-right.
 *
 * Geometry is the completed badge's, because both are terminal states
 * and a finished turn's badge belongs in the same corner whichever way
 * it finished. Static for the same reason: an error is not waiting on
 * you, so it does not breathe the way `awaiting` does.
 */
function ErrorBadge({ size }: { size: number }) {
  const glyph = Math.round(size * 0.65)
  return (
    <span
      style={{
        position: 'absolute',
        right: -Math.round(size * 0.15),
        bottom: -Math.round(size * 0.15),
        width: size,
        height: size,
        borderRadius: size,
        background: 'var(--status-error)',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        boxShadow: '0 0 0 1.5px var(--background)',
        color: 'var(--background)',
      }}
    >
      <svg
        width={glyph}
        height={glyph}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="3.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        // Same cmdk sizing rule as CompletedBadge: attributes alone lose
        // to its descendant-SVG selector inside the TabSwitcher.
        style={{ width: glyph, height: glyph }}
        aria-hidden="true"
      >
        <path d="M12 6.5v7" />
        {/* Zero-length, so a round cap renders it as a dot at the same
            stroke weight as the bar above it. */}
        <path d="M12 17.6h.01" />
      </svg>
    </span>
  )
}

/** Amber chat bubble, top-right, breathing. */
function AwaitingBadge({ size }: { size: number }) {
  return (
    <span
      className="animate-[agent-breathe_1.8s_ease-in-out_infinite] motion-reduce:animate-none"
      style={{
        position: 'absolute',
        right: -Math.round(size * 0.2),
        top: -Math.round(size * 0.2),
        width: size,
        height: size,
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="var(--status-awaiting)"
        stroke="var(--background)"
        strokeWidth="1.4"
        strokeLinejoin="round"
        style={{ width: size, height: size }}
        aria-hidden="true"
      >
        <path d="M3.2 4.5 A 1.8 1.8 0 0 1 5 2.7 h 14 A 1.8 1.8 0 0 1 20.8 4.5 v 10 A 1.8 1.8 0 0 1 19 16.3 H 10.3 l -4.6 3.8 a 0.5 0.5 0 0 1 -0.8 -0.4 v -3.4 H 5 A 1.8 1.8 0 0 1 3.2 14.5 z" />
        <circle
          cx="8"
          cy="9.5"
          r="1.3"
          fill="var(--background)"
          stroke="none"
        />
        <circle
          cx="12"
          cy="9.5"
          r="1.3"
          fill="var(--background)"
          stroke="none"
        />
        <circle
          cx="16"
          cy="9.5"
          r="1.3"
          fill="var(--background)"
          stroke="none"
        />
      </svg>
    </span>
  )
}
