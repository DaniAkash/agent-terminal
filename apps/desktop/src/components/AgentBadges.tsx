/**
 * The state badges drawn over a tab's icon: an agent's mark, or the tile of
 * a program that reports its own status.
 */

/** Green check, bottom-right. */
export function CompletedBadge({ size }: { size: number }) {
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
export function ErrorBadge({ size }: { size: number }) {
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
export function AwaitingBadge({ size }: { size: number }) {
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
