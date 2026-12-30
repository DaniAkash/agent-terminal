import { listen } from '@tauri-apps/api/event'
import { isStaleAgentClear } from '@/modules/mods/mod-listener.helpers'
import {
  $tabMeta,
  type AgentBlockedKind,
  type AgentChild,
  type AgentTurnState,
  clearTabMeta,
  type GitInfo,
  type ProcessInfo,
  type ReportedProgram,
  type TabStatus,
  type TabType,
  updateTabMeta,
} from '@/modules/stores/$tabMeta'

/* ---------------------------------------------------------------------------
 * done-linger timers
 *
 * When status flips to 'done' we stamp `doneAt` in the store and schedule a
 * single per-tab timer that clears it after 10s. Every TabStatusIcon then
 * derives its visual from `doneAt` directly, so the sidebar and the Cmd+P
 * palette can never disagree on whether the green dot is lit (the previous
 * per-instance setTimeout was the source of the bug).
 * -------------------------------------------------------------------------*/

const DONE_LINGER_MS = 10_000
const doneLingerTimers = new Map<string, ReturnType<typeof setTimeout>>()

function cancelDoneLinger(tabId: string): void {
  const t = doneLingerTimers.get(tabId)
  if (t) {
    clearTimeout(t)
    doneLingerTimers.delete(tabId)
  }
}

function scheduleDoneLinger(tabId: string): void {
  cancelDoneLinger(tabId)
  const t = setTimeout(() => {
    doneLingerTimers.delete(tabId)
    updateTabMeta(tabId, { doneAt: undefined })
  }, DONE_LINGER_MS)
  doneLingerTimers.set(tabId, t)
}

type ModEventPayload = {
  tabId: string
  modId: string
  event: string
  data: unknown
}

/**
 * Starts listening for `mod:event` events from the Rust MOD engine and
 * dispatches them into `$tabMeta`. Call once during app bootstrap, before render.
 *
 * Returns an unlisten function — call it to stop listening (e.g. in tests).
 */
export async function startModListener(): Promise<() => void> {
  return listen<ModEventPayload>('mod:event', (e) => {
    dispatch(e.payload)
  })
}

type ProgramResumeChange =
  | { state: 'record'; reported: ReportedProgram }
  | { state: 'cleared'; pid: number }
  | { state: 'gone' }

/** What a verified OSC 7577 report, or its owner exiting, did to a tab. */
function applyProgramResume(tabId: string, change: ProgramResumeChange): void {
  if (change.state === 'record') {
    updateTabMeta(tabId, {
      reported: change.reported,
      reportedGone: undefined,
      resumeCleared: undefined,
    })
  } else if (change.state === 'cleared') {
    updateTabMeta(tabId, {
      reported: undefined,
      reportedGone: undefined,
      resumeCleared: { pid: change.pid, at: Date.now() },
    })
  } else {
    updateTabMeta(tabId, { reportedGone: true })
  }
}

function applyTabType(tabId: string, data: unknown): void {
  const {
    type,
    agent_id: agentId,
    display_name: agentDisplayName,
    cmd,
    env: agentEnv,
    pid: agentPid,
  } = data as {
    type: TabType
    agent_id?: string
    display_name?: string
    cmd?: string
    env?: Record<string, string>
    pid?: number
  }
  if (type === 'shell') {
    if (isStaleAgentClear($tabMeta.get()[tabId]?.agentId, agentId)) return
    updateTabMeta(tabId, {
      type,
      agentId: undefined,
      agentDisplayName: undefined,
      agentCmd: undefined,
      agentSessionId: undefined,
      agentEnv: undefined,
      agentPid: undefined,
      // Clear hook-driven state when the agent process exits.
      agentState: undefined,
      agentMessage: undefined,
    })
  } else {
    // agentDisplayName comes from the per-agent mod (which sources it
    // from the agent registry). We never look it up consumer-side,
    // adding a new agent must work with zero changes here.
    updateTabMeta(tabId, {
      type,
      agentId,
      agentDisplayName,
      agentCmd: cmd,
      agentEnv,
      agentPid,
    })
  }
}

function dispatch({
  tabId,
  modId: _modId,
  event,
  data,
}: ModEventPayload): void {
  // Guard against malformed payloads — Rust controls the emitter, but a
  // bad payload should never crash the global listener.
  if (data !== null && data !== undefined && typeof data !== 'object') return
  switch (event) {
    case 'status_changed': {
      const { status, exitCode } = data as {
        status: TabStatus
        exitCode?: number
      }
      if (status === 'done') {
        updateTabMeta(tabId, { status, exitCode, doneAt: Date.now() })
        scheduleDoneLinger(tabId)
      } else {
        // Any other transition (running, error, idle) cancels the linger
        // and clears the timestamp so the dot reflects the new status.
        cancelDoneLinger(tabId)
        updateTabMeta(tabId, { status, exitCode, doneAt: undefined })
      }
      break
    }
    case 'tab_type_changed': {
      applyTabType(tabId, data)
      break
    }
    case 'agent_session': {
      const { session_id: agentSessionId } = data as { session_id: string }
      updateTabMeta(tabId, { agentSessionId })
      break
    }
    case 'program_resume': {
      applyProgramResume(tabId, data as ProgramResumeChange)
      break
    }
    case 'cwd_changed': {
      const { cwd } = data as { cwd: string }
      updateTabMeta(tabId, { cwd })
      break
    }
    case 'git_info': {
      updateTabMeta(tabId, { git: (data as GitInfo) ?? undefined })
      break
    }
    case 'process_info': {
      const { processes, nestedShellIdle } = data as {
        processes: ProcessInfo[]
        nestedShellIdle?: boolean
      }
      const ports = processes.flatMap((p) => p.listeningPorts ?? [])
      updateTabMeta(tabId, {
        processes,
        nestedShellIdle: nestedShellIdle ?? false,
        listeningPorts: [...new Set(ports)],
      })
      break
    }
    case 'programs_changed': {
      const { programs } = data as { programs: string[] }
      updateTabMeta(tabId, {
        programs: programs.length > 0 ? programs : undefined,
      })
      break
    }
    case 'listening_ports': {
      const { ports } = data as { ports: number[] }
      updateTabMeta(tabId, { listeningPorts: ports })
      break
    }
    case 'agent_state_changed': {
      const { state, message, kind, title, progress, children } = data as {
        state: AgentTurnState
        message?: string
        kind?: AgentBlockedKind
        title?: string
        progress?: number
        children?: AgentChild[]
      }
      // Every field is reset on each transition, including to undefined. A
      // report replaces its record wholesale on the Rust side, so a value
      // kept here because the next payload omitted it would outlive the
      // record it came from.
      updateTabMeta(tabId, {
        agentState: state,
        agentMessage: message ?? undefined,
        agentKind: kind ?? undefined,
        agentTitle: title ?? undefined,
        agentProgress: progress ?? undefined,
        agentChildren: children ?? undefined,
      })
      break
    }
    case 'closed': {
      // EchoMod fires this — used to GC stale tabMeta entries on tab close.
      cancelDoneLinger(tabId)
      clearTabMeta(tabId)
      break
    }
  }
}
