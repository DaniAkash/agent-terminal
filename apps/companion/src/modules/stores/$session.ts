import { map } from 'nanostores'
import type { ProjectSummary } from '@/modules/wss/protocol.gen'
import type { Route } from '@/modules/wss/route.helpers'

type SessionStatus =
  | 'disconnected'
  /** The person chose Disconnect; nothing reconnects until they ask. */
  | 'stopped'
  | 'connecting'
  | 'connected'
  | 'auth_failed'
  | 'unreachable'

type Session = {
  status: SessionStatus
  deviceName: string | null
  projects: ProjectSummary[]
  /**
   * Whether `projects` came from this connection's own Projects frame.
   *
   * `connected` is set on auth_ok, which the desktop sends BEFORE the tree, so
   * status alone cannot distinguish "no projects" from "not told yet". On a
   * reconnect the array still holds the previous session's tree. Anything that
   * branches on the tree's contents waits for this instead.
   */
  projectsLoaded: boolean
  lastError: string | null
  lastConnectedAt: number | null
  /** Route of the current or, during an outage, the last connection. */
  route: Route | null
  /**
   * When the last working connection was lost, while it stays lost. Null
   * when connected and on a cold start that has not connected yet: the
   * difference between Reconnecting and Connecting.
   */
  downSince: number | null
  /** Keystrokes typed during an outage, waiting for the connection. */
  queued: number
}

export const $session = map<Session>({
  status: 'disconnected',
  deviceName: null,
  projects: [],
  projectsLoaded: false,
  lastError: null,
  lastConnectedAt: null,
  route: null,
  downSince: null,
  queued: 0,
})

export function resetSession(): void {
  $session.set({
    status: 'disconnected',
    deviceName: null,
    projects: [],
    projectsLoaded: false,
    lastError: null,
    lastConnectedAt: null,
    route: null,
    downSince: null,
    queued: 0,
  })
}
