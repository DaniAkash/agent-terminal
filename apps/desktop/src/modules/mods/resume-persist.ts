import { createTabWriteQueue } from '@/modules/mods/tab-write-queue'
import { updateTabResume } from '@/modules/stores/$projects'
import {
  $tabMeta,
  type ProcessInfo,
  type TabMeta,
} from '@/modules/stores/$tabMeta'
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
function foregroundProcess(meta: TabMeta): ProcessInfo | undefined {
  const named = (meta.processes ?? []).filter(
    (process) => process.name.length > 0,
  )
  return named.length === 1 ? named[0] : undefined
}

/** A non-empty variable map, or nothing. */
function nonEmpty(
  env: Record<string, string> | undefined,
): Record<string, string> | undefined {
  return env && Object.keys(env).length > 0 ? env : undefined
}

/** Whitespace tokens of a `ps -o args=` line. */
function tokens(line: string | undefined): string[] {
  return line?.trim().split(/\s+/).filter(Boolean) ?? []
}

type Observed = {
  program: string
  argv: string[]
  agentId?: string
  env?: Record<string, string>
}

/** What the tab is running, as far as it may be written down. */
function observed(meta: TabMeta): Observed | undefined {
  const agentArgv = tokens(meta.agentCmd)
  if (meta.agentId && agentArgv.length > 0) {
    return {
      program: basename(agentArgv[0]),
      argv: agentArgv,
      agentId: meta.agentId,
      env: nonEmpty(meta.agentEnv),
    }
  }
  const foreground = foregroundProcess(meta)
  if (!foreground) return undefined
  if (!foreground.trusted) return { program: foreground.name, argv: [] }
  return {
    program: foreground.name,
    argv: tokens(foreground.command),
    env: nonEmpty(foreground.keptEnv),
  }
}

/**
 * The record of what a tab is running, from what the process scan already saw.
 *
 * A record is written for any program, not only a recognised agent: a program
 * nothing can restart is still worth naming, because a tab that comes back as
 * a shell can then say what it was. Whether it may actually come back is
 * decided on the Rust side against the recipe table.
 *
 * `argv` is recorded for a recognised agent, and for any other program only
 * when the process scan marked it trusted, which Rust decides against the
 * resume rules. This side never judges trust: the Rust writer of
 * `projects.json` asks the same rules again and drops the command line of
 * anything they do not trust, an agent whose recipe is turned off included.
 * Both lines are `ps -o args=` output, so argv comes back as whitespace
 * tokens and an argument that itself contained a space cannot be recovered.
 *
 * `env` holds the values of the variables the recipe or rule keeps, as the
 * program was started with them. Rust reads only those names, so nothing else
 * from a program's environment ever reaches this side.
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
  const seen = observed(meta)
  if (!seen) return null
  const { program, argv, agentId, env } = seen
  return {
    program,
    cwd: meta.cwd,
    ...(argv.length > 0 ? { argv } : {}),
    ...(agentId ? { agentId } : {}),
    ...(agentId && meta.agentSessionId
      ? { sessionId: meta.agentSessionId }
      : {}),
    ...(env ? { env } : {}),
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
        ...Object.entries(record.env ?? {}).flat(),
        ...(record.argv ?? []),
      ].join('\u0000')
      if (lastSeen.get(tabKey) === seen) continue
      lastSeen.set(tabKey, seen)
      queue(tabKey, record)
    }
  })
}
