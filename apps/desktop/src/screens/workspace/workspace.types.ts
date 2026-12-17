/**
 * What a tab was running, written down while the program is alive so a tab
 * that never got the chance to close has something to come back to.
 *
 * `argv` is the observed command line split on whitespace, not a rebuilt one.
 * The flag policy that decides what may come back lives in the Rust agent
 * registry and is applied when the tab is restored, so a record written by an
 * older build is judged by the current rules rather than trusted.
 */
export type ResumeRecord = {
  argv: string[]
  cwd: string
  agentId: string
  /**
   * The conversation the tab was in, pinned while the agent was running. A
   * record written before anything pinned has none, and falls back to the
   * newest conversation for its directory.
   */
  sessionId?: string
  /**
   * Epoch milliseconds, the same clock every other timestamp on a tab is
   * kept in, so a record can be compared against one without a conversion
   * nobody would remember to write.
   */
  recordedAt: number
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
  pinned: boolean
  lastCwd?: string
  /** True once the user has explicitly renamed this tab via the inline editor. */
  userRenamed?: boolean
  /** What this tab was running. Absent while it has only ever been a shell. */
  resume?: ResumeRecord
}

export type Project = {
  id: string
  name: string
  path: string
  tabs: Tab[]
  pinned: boolean
  /**
   * Whether the project row is expanded in the sidebar.
   * Persisted so the layout survives restarts.
   * Defaults to true for projects that pre-date this field (undefined → expanded).
   */
  isExpanded?: boolean
}
