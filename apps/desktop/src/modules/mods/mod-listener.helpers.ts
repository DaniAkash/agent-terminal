/**
 * Whether a tab's "back to a shell" event belongs to an agent the tab is
 * not running, and must be dropped.
 *
 * The clear names the agent whose process went away. A tab running Claude
 * can still see one for a codex process Claude started; applying it would
 * wipe Claude's command, pid and resume record.
 */
export function isStaleAgentClear(
  currentAgentId: string | undefined,
  clearedAgentId: string | undefined,
): boolean {
  return (
    clearedAgentId !== undefined &&
    currentAgentId !== undefined &&
    clearedAgentId !== currentAgentId
  )
}
