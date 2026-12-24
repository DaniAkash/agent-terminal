import { Channel, invoke } from '@tauri-apps/api/core'
import type { TabRecord } from '@/modules/resume/restore'
import { projectsForDisk } from '@/modules/stores/$projects.helpers'
import type { SyncProject } from '@/modules/wss-bridge/projects-sync.helpers'
import type { Project } from '@/screens/workspace/workspace.types'

export type PtyDataCallback = (data: string) => void

/** What opening a tab did. */
export type OpenedTab = {
  /** True when a new pty was spawned, false when one was already running. */
  spawned: boolean
  /**
   * Why a tab that had a record came back as a plain shell. Absent when the
   * tab resumed, and when nothing was asked for.
   */
  resumeRefused?: string
  /**
   * What was wrong with `resume-rules.json`, for a tab that asked to come
   * back while some of the file was being ignored.
   */
  resumeWarning?: string
}

/**
 * Opens a pty for the given tabId and wires a direct Channel for PTY output.
 *
 * Says whether a new pty was spawned or one was already running, and why a
 * tab that had a record came back as a plain shell. The onData callback is
 * called directly by the Channel: no global event bus, no fan-out to other
 * tabs' listeners.
 *
 * `cwd` and `projectPath` are sent as two candidates, not one resolved path.
 * A persisted cwd can name a directory that has since been deleted, and only
 * Rust can check that before handing it to the spawn.
 *
 * `resumeRecords` carries every record in the tab's project when the tab is
 * allowed to come back as the program it was running, and is null for a plain
 * shell. Rust decides what the records are worth; this side only decides
 * whether to ask.
 *
 * When the tab is closed, IPC.closeTab() removes the pty from the map. The
 * reader thread detects a Channel send error on the next write and exits.
 * Do not rely on GC of the JS closure alone to stop the thread — always call
 * IPC.closeTab() explicitly when tearing down a tab.
 */
export function openTab(
  tabId: string,
  cwd: string | undefined,
  projectPath: string | undefined,
  resumeRecords: TabRecord[] | null,
  onData: PtyDataCallback,
): Promise<OpenedTab> {
  const channel = new Channel<{ data: string }>()
  channel.onmessage = (payload) => onData(payload.data)
  return invoke<OpenedTab>('open_tab', {
    tabId,
    cwd,
    projectPath,
    resumeRecords,
    onData: channel,
  })
}

export const IPC = {
  openTab,

  /**
   * Start a tab's recorded program without waiting for the tab to be opened,
   * for a tab marked to come back at launch.
   *
   * Resolves to the stated reason when the record is refused, and to null
   * when the program started. The directory comes from the record, so no
   * candidates are sent. Nothing is rendered: the pty runs with no channel
   * until the tab is opened, which reattaches to it.
   */
  resumeTab: (tabId: string, resumeRecords: TabRecord[]) =>
    invoke<string | null>('resume_tab', { tabId, resumeRecords }),

  writePty: (tabId: string, data: string) =>
    invoke<void>('write_pty', { tabId, data }),

  resizePty: (tabId: string, cols: number, rows: number) =>
    invoke<void>('resize_pty', { tabId, cols, rows }),

  closeTab: (tabId: string) => invoke<void>('close_tab', { tabId }),

  saveProjects: (projects: Project[]) =>
    invoke<void>('save_projects', { projects: projectsForDisk(projects) }),

  /**
   * Push the current `$projects` snapshot into the Rust WSS ProjectsCache
   * so mobile clients see it. Fired alongside `saveProjects` on every
   * mutation. Fire-and-forget: any error is a mobile-only feature dropout,
   * never a desktop UI failure.
   *
   * `hydrated` tells Rust that the React `$projects` store is live and
   * ready to receive `wss:mobile_op` events. Bootstrap's initial call
   * from `main.tsx` sets it to true after listProjects() resolves;
   * subsequent per-mutation calls also set true (idempotent). Rust
   * gates all CRUD dispatch on this flag so mobile ops arriving during
   * the cold-start window get a clean OpError instead of a lost event.
   */
  syncProjectsToWss: (projects: SyncProject[], hydrated: boolean) =>
    invoke<void>('sync_projects_to_wss', { projects, hydrated }),

  /**
   * Report a mobile CRUD op failure back to the WSS server. The server
   * routes the resulting OpError frame to the client that fired the op.
   * `connectionId` was supplied in the wss:mobile_op event payload and
   * is required for the compound (connection_id, op_id) inbox key.
   */
  reportMobileOpError: (connectionId: number, opId: number, reason: string) =>
    invoke<void>('report_mobile_op_error', { connectionId, opId, reason }),

  /**
   * Report a mobile CRUD op succeeded back to the WSS server so the
   * originating client's pending promise resolves. Called after the
   * $projects store action returns without throwing.
   */
  reportMobileOpOk: (connectionId: number, opId: number) =>
    invoke<void>('report_mobile_op_ok', { connectionId, opId }),

  listProjects: () => invoke<unknown[]>('list_projects'),

  /** Moves the window with the mouse for the press just made on a drag region. */
  armWindowDrag: () => invoke<void>('arm_window_drag'),
}
