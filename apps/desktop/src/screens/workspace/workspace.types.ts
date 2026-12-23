/**
 * What a tab was running, written down while the program is alive so a tab
 * that never got the chance to close has something to come back to.
 *
 * Recording and restarting are two questions, not one. A record is written
 * for any program a tab was seen running; whether that program may be started
 * again is decided on the Rust side when the tab is restored, so a program
 * nothing knows how to start is named here rather than forgotten.
 *
 * In memory `argv` is the observed command line split on whitespace. On disk
 * it is the command that would be run again, rebuilt by Rust when it writes
 * `projects.json`, and judged again when the tab is restored, so a record
 * written by an older build is held to the current rules rather than trusted.
 */
export type ResumeRecord = {
  /** The program the tab was running, by the name the process scan reported. */
  program: string
  /**
   * The command line. Written to disk only for a program a built-in recipe or
   * a user rule trusts, and then only as the command that would be run again,
   * so a prompt, a flag the recipe does not keep and its value never reach
   * `projects.json`, which is plaintext and could otherwise hold a bearer
   * token or a database URL. Any other program is recorded by name alone.
   */
  argv?: string[]
  cwd: string
  /**
   * The agent the program was recognised as. Absent for a program the
   * registry does not know, which is every program that cannot come back.
   */
  agentId?: string
  /**
   * The conversation the tab was in, pinned while the agent was running. A
   * record written before anything pinned has none, and falls back to the
   * newest conversation for its directory.
   */
  sessionId?: string
  /**
   * The variables the program's recipe keeps, with the values the program
   * was started with. Stored in plaintext, which is the trade for naming a
   * variable to keep.
   */
  env?: Record<string, string>
  /**
   * Epoch milliseconds, the same clock every other timestamp on a tab is
   * kept in, so a record can be compared against one without a conversion
   * nobody would remember to write.
   */
  recordedAt: number
  /**
   * `reported` when the program told the terminal how to start it again over
   * OSC 7577. Absent for a program the process scan found.
   */
  source?: 'reported'
  /**
   * Why the recorded invocation cannot come back, on a record whose command
   * line was dropped when it was written because its recipe refused it. Names
   * a flag or a subcommand at most, never a value. Written by Rust only.
   */
  refusal?: string
}

export type Tab = {
  id: string
  /**
   * Deduplication key and display name.
   * When `userRenamed` is true this is always shown as-is.
   * When `userRenamed` is absent/false the UI derives the display label from
   * the tab's live CWD instead (see `resolveTabLabel`).
   */
  label: string
  cmd: string
  lastCwd?: string
  /** True once the user has explicitly renamed this tab via the inline editor. */
  userRenamed?: boolean
  /**
   * What this tab was running. Absent while it has only ever been a shell,
   * and present for a recorded program whether or not it can come back.
   */
  resume?: ResumeRecord
  /**
   * The `recordedAt` of the record this tab has already tried to come back
   * from, written down before the attempt is made rather than after it.
   *
   * At most once per record is the whole point. A program that takes the app
   * down with it on restore would otherwise take it down on every launch for
   * as long as the record survives, which is the worst thing this feature can
   * do. A record written since is a different record and is tried on its own
   * terms.
   */
  resumeAttempt?: number
  /**
   * Come back at launch rather than when the tab is first opened. Off by
   * default, because the lazy path costs nothing: a pane is mounted the first
   * time a tab is visited anyway. On for an agent tab that should be back and
   * ready before anyone goes looking for it.
   */
  resumeEager?: boolean
  /**
   * The key this tab's terminal runs under, when it is not the tab's place
   * (`makeTabKey(projectId, id)`). Set when a tab moves to another project:
   * the running shell carries its key in `AGENT_TERMINAL_TAB_ID` and agent
   * hooks report back with it, and a process's environment cannot change.
   *
   * In memory only. Never written to `projects.json`, because every terminal
   * starts again under its tab's place on the next launch.
   */
  runtimeKey?: string
}

export type Project = {
  id: string
  name: string
  path: string
  tabs: Tab[]
  /**
   * Whether the project row is expanded in the sidebar.
   * Persisted so the layout survives restarts.
   * Defaults to true for projects that pre-date this field (undefined → expanded).
   */
  isExpanded?: boolean
  /**
   * Whether this project's tabs may come back as the programs they were
   * running. Undefined means they may, like `isExpanded`.
   *
   * Starting a program nobody asked for in this moment is a real action, so
   * there has to be somewhere to say no to it for one project without
   * turning it off everywhere.
   */
  resumeEnabled?: boolean
}
