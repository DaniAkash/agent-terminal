import { createTabWriteQueue } from '@/modules/mods/tab-write-queue'
import { updateTabResume } from '@/modules/stores/$projects'
import { $tabMeta, type TabMeta } from '@/modules/stores/$tabMeta'
import type { ResumeRecord } from '@/screens/workspace/workspace.types'

const DEBOUNCE_MS = 750

/**
 * The record of what a tab is running, from what the process scan already saw.
 *
 * `agentCmd` is a `ps -o args=` line, so argv comes back as whitespace tokens
 * and an argument that itself contained a space cannot be recovered. Nothing
 * that comes back carries one today: a prompt is a plain argument, and plain
 * arguments are not restored.
 *
 * `sessionId` is absent until the pin settles, which is a second or two after
 * the agent is first seen. The record is rewritten when it arrives, which is
 * why the session is part of what counts as a change.
 */
export function resumeRecordFor(
  meta: TabMeta | undefined,
  nowMs: number,
): ResumeRecord | null {
  if (!meta?.agentId || !meta.agentCmd || !meta.cwd) return null
  const argv = meta.agentCmd.trim().split(/\s+/).filter(Boolean)
  if (argv.length === 0) return null
  return {
    argv,
    cwd: meta.cwd,
    agentId: meta.agentId,
    ...(meta.agentSessionId ? { sessionId: meta.agentSessionId } : {}),
    recordedAt: nowMs,
  }
}

/**
 * Writes down what each tab is running, so a tab that never got to close can
 * be put back.
 *
 * Nothing here ever clears a record. The tab owns it, so closing the tab takes
 * the record with it, and a deliberate close is the one ending after which a
 * tab must not come back. Every other ending has to keep it, including the one
 * that looks most like a reason to clear: a quit tears the pty down, which the
 * process scan reports as the agent going away, so clearing on that report
 * would make a normal restart the single case that never resumes.
 *
 * Called once in main.tsx bootstrap, after startModListener().
 */
export function startResumePersist(): void {
  const lastSeen = new Map<string, string>()
  const queue = createTabWriteQueue<ResumeRecord>(DEBOUNCE_MS, updateTabResume)

  $tabMeta.subscribe((allMeta) => {
    for (const [tabKey, meta] of Object.entries(allMeta)) {
      const record = resumeRecordFor(meta, Date.now())
      if (!record) continue
      // Everything but the timestamp, so a re-report of the same program does
      // not queue a write whose only change is the clock.
      const seen = [
        record.agentId,
        record.cwd,
        record.sessionId ?? '',
        ...record.argv,
      ].join('\u0000')
      if (lastSeen.get(tabKey) === seen) continue
      lastSeen.set(tabKey, seen)
      queue(tabKey, record)
    }
  })
}
