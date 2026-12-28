export type HomeKind =
  | 'unpaired'
  | 'connecting'
  | 'connected'
  | 'unreachable'
  | 'disconnected'

export interface HomeKindInput {
  hasRecord: boolean
  /** Raw `$session.status`. */
  status: string
}

/**
 * Which Home to show.
 *
 * `disconnected` is only the person's own Disconnect. The session's plain
 * `disconnected` status is also the idle value before the first ladder
 * pass, so it still reads as Connecting.
 */
export function homeKind(input: HomeKindInput): HomeKind {
  if (!input.hasRecord) return 'unpaired'
  if (input.status === 'connected') return 'connected'
  if (input.status === 'user_disconnected') return 'disconnected'
  if (input.status === 'unreachable' || input.status === 'auth_failed') {
    return 'unreachable'
  }
  return 'connecting'
}

export function disconnectedCopy(desk: string | null): {
  title: string
  body: string
  reconnect: string
} {
  return {
    title: `Disconnected from ${desk ?? 'your desktop'}`,
    body: 'It stays disconnected until you reconnect.',
    reconnect: 'Reconnect',
  }
}
