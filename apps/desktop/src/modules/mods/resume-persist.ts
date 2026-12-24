import { createTabWriteQueue } from '@/modules/mods/tab-write-queue'
import { $projects, updateTabResume } from '@/modules/stores/$projects'
import {
  $tabMeta,
  type ProcessInfo,
  type ReportedProgram,
  type TabMeta,
} from '@/modules/stores/$tabMeta'
import { placeOfRuntimeKey } from '@/screens/workspace/workspace.helpers'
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
  sessionId?: string
  env?: Record<string, string>
  cwd?: string
  source?: 'reported'
}

/**
 * The tab's reported program, while it still stands. One whose process has
 * exited stands until the scan stops seeing that process as well: a quit ends
 * every program at once, and giving way to the scan in that moment would
 * replace the program's exact command with whatever the scan can rebuild.
 */
function standingReport(meta: TabMeta): ReportedProgram | undefined {
  const reported = meta.reported
  if (!reported || !meta.reportedGone) return reported
  const stillSeen =
    meta.agentPid === reported.pid ||
    (meta.processes ?? []).some((process) => process.pid === reported.pid)
  return stillSeen ? reported : undefined
}

/**
 * The conversation a reported program is in. Where the scan pinned one for the
 * same process, that pin wins: it is read from the agent's own session registry
 * every couple of seconds and checked against the process's start time, while
 * a report is whatever its sender said last. Claude Code is the case this is
 * for, since it is reported by a hook rather than by itself.
 */
function reportedSession(
  meta: TabMeta,
  reported: ReportedProgram,
): string | undefined {
  const pinned =
    meta.agentPid === reported.pid ? meta.agentSessionId : undefined
  return pinned ?? reported.sessionId
}

/** What the tab is running, as far as it may be written down. */
function observed(meta: TabMeta): Observed | undefined {
  const reported = standingReport(meta)
  if (reported) {
    return {
      program: reported.program,
      argv: reported.argv ?? [],
      agentId: reported.agentId,
      sessionId: reportedSession(meta, reported),
      env: nonEmpty(reported.env),
      cwd: reported.cwd,
      source: 'reported',
    }
  }
  // A program that asked to be forgotten is not recorded again from what
  // the scan still sees of it.
  const cleared = meta.resumeCleared?.pid
  const agentArgv = tokens(meta.agentCmd)
  if (
    meta.agentId &&
    agentArgv.length > 0 &&
    (cleared === undefined || meta.agentPid !== cleared)
  ) {
    return {
      program: basename(agentArgv[0]),
      argv: agentArgv,
      agentId: meta.agentId,
      sessionId: meta.agentSessionId,
      env: nonEmpty(meta.agentEnv),
    }
  }
  const foreground = foregroundProcess(meta)
  if (!foreground || foreground.pid === cleared) return undefined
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
 * `projects.json` asks the same rules again, drops the command line of
 * anything they do not trust, an agent whose recipe is turned off included,
 * and for the rest writes only the command that would be run again.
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
 *
 * A program that reported itself over OSC 7577 is the tab's record while it
 * stands, ahead of anything the scan sees, because it said exactly how it
 * comes back. Its command line arrives only if Rust found it trusted, so the
 * same privacy rule holds for it as for everything else.
 */
export function resumeRecordFor(
  meta: TabMeta | undefined,
  nowMs: number,
): ResumeRecord | null {
  if (!meta) return null
  const seen = observed(meta)
  if (!seen) return null
  const { program, argv, agentId, sessionId, env, source } = seen
  const cwd = seen.cwd ?? meta.cwd
  if (!cwd) return null
  return {
    program,
    cwd,
    ...(argv.length > 0 ? { argv } : {}),
    ...(agentId ? { agentId } : {}),
    ...(sessionId ? { sessionId } : {}),
    ...(env ? { env } : {}),
    ...(source ? { source } : {}),
    recordedAt: nowMs,
  }
}

/**
 * Everything but the timestamp, so a re-report of the same program does not
 * queue a write whose only change is the clock.
 */
function changeKey(record: ResumeRecord): string {
  return [
    record.program,
    record.agentId ?? '',
    record.cwd,
    record.sessionId ?? '',
    record.source ?? '',
    ...Object.entries(record.env ?? {}).flat(),
    ...(record.argv ?? []),
  ].join('\u0000')
}

/** The record on disk for a tab, as `$projects` holds it. */
function storedRecord(tabKey: string): ResumeRecord | undefined {
  const place = placeOfRuntimeKey($projects.get(), tabKey)
  if (!place) return undefined
  return $projects
    .get()
    .find((p) => p.id === place.projectId)
    ?.tabs.find((t) => t.id === place.tabId)?.resume
}

/**
 * Writes down what each tab is running, so a tab that never got to close can
 * be put back.
 *
 * A record is cleared only when a program that reported itself over OSC 7577
 * asks to be forgotten, and only a record that program reported. Otherwise
 * the tab owns it, so closing the tab takes the record with it, and a
 * deliberate close is the one ending after which a tab must not come back.
 * Every other ending has to keep it, including the one that looks most like
 * a reason to clear: a quit tears the pty down, which the process scan
 * reports as the agent going away, so clearing on that report would make a
 * normal restart the single case that never resumes.
 *
 * Called once in main.tsx bootstrap, after startModListener().
 */
export function startResumePersist(): void {
  const lastSeen = new Map<string, string>()
  const lastQueued = new Map<string, ResumeRecord>()
  const lastCleared = new Map<string, number>()
  const queue = createTabWriteQueue<ResumeRecord | null>(
    DEBOUNCE_MS,
    updateTabResume,
  )

  /** Forget a reported record whose program asked to be forgotten. */
  const clearIfAsked = (tabKey: string, meta: TabMeta) => {
    const cleared = meta.resumeCleared
    if (!cleared || lastCleared.get(tabKey) === cleared.at) return
    lastCleared.set(tabKey, cleared.at)
    const current = lastQueued.get(tabKey) ?? storedRecord(tabKey)
    if (current?.source !== 'reported') return
    lastSeen.delete(tabKey)
    lastQueued.delete(tabKey)
    queue(tabKey, null)
  }

  $tabMeta.subscribe((allMeta) => {
    for (const [tabKey, meta] of Object.entries(allMeta)) {
      clearIfAsked(tabKey, meta)
      const record = resumeRecordFor(meta, Date.now())
      if (!record) continue
      const seen = changeKey(record)
      if (lastSeen.get(tabKey) === seen) continue
      lastSeen.set(tabKey, seen)
      lastQueued.set(tabKey, record)
      queue(tabKey, record)
    }
  })
}
