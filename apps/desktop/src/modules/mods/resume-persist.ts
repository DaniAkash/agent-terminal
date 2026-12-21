import { createTabWriteQueue } from '@/modules/mods/tab-write-queue'
import { updateTabResume } from '@/modules/stores/$projects'
import { $tabMeta, type TabMeta } from '@/modules/stores/$tabMeta'
import type { ResumeRecord } from '@/screens/workspace/workspace.types'

const DEBOUNCE_MS = 750

/** The last path segment, for an `argv[0]` that was spelled as a full path. */
function basename(token: string): string {
  return token.slice(token.lastIndexOf('/') + 1)
}

/**
 * The one program this tab is running, by the name the process scan reported.
 *
 * Ambiguity is answered with nothing rather than a guess, the same way the
 * scan answers it: naming a tab after whichever of two programs was listed
 * first would be a coin toss, and the name is the whole of what is recorded
 * for a program that cannot come back.
 */
function foregroundProgram(meta: TabMeta): string | undefined {
  const names = (meta.processes ?? [])
    .map((process) => process.name)
    .filter((name) => name.length > 0)
  return names.length === 1 ? names[0] : undefined
}

/**
 * The record of what a tab is running, from what the process scan already saw.
 *
 * A record is written for any program, not only a recognised agent: a program
 * nothing can restart is still worth naming, because a tab that comes back as
 * a shell can then say what it was. Whether it may actually come back is
 * decided on the Rust side against the recipe table.
 *
 * `argv` is recorded only for a recognised agent, which is the only program a
 * recipe can exist for. `agentCmd` is a `ps -o args=` line, so argv comes back
 * as whitespace tokens and an argument that itself contained a space cannot be
 * recovered. Nothing that comes back carries one today: a prompt is a plain
 * argument, and plain arguments are not restored.
 *
 * `sessionId` is absent until the pin settles, which is a second or two after
 * the agent is first seen. The record is rewritten when it arrives, which is
 * why the session is part of what counts as a change.
 */
export function resumeRecordFor(
  meta: TabMeta | undefined,
  nowMs: number,
): ResumeRecord | null {
  if (!meta?.cwd) return null
  const argv = meta.agentCmd?.trim().split(/\s+/).filter(Boolean) ?? []
  const agentId = meta.agentId && argv.length > 0 ? meta.agentId : undefined
  const program = agentId ? basename(argv[0]) : foregroundProgram(meta)
  if (!program) return null
  return {
    program,
    cwd: meta.cwd,
    ...(agentId ? { argv, agentId } : {}),
    ...(agentId && meta.agentSessionId
      ? { sessionId: meta.agentSessionId }
      : {}),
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
        record.program,
        record.agentId ?? '',
        record.cwd,
        record.sessionId ?? '',
        ...(record.argv ?? []),
      ].join('\u0000')
      if (lastSeen.get(tabKey) === seen) continue
      lastSeen.set(tabKey, seen)
      queue(tabKey, record)
    }
  })
}
