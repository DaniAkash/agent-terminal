import { Hint } from '@/components/Hint'

/**
 * 🤘 badge shown when an agent tab is running with full permissions.
 *
 * - claude-code: --dangerously-skip-permissions
 * - codex:       --yolo
 *
 * The badge and hint are the same regardless of which flag triggered it.
 */
export function DangerBadge() {
  return (
    <Hint label="Started with all permissions">
      <span
        role="img"
        aria-label="Started with all permissions"
        data-preview-quiet
        className="text-caption inline-flex shrink-0 items-center justify-center leading-none"
      >
        🤘
      </span>
    </Hint>
  )
}
