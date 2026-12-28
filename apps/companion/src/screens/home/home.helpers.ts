export type HomeKind =
  | 'revoked'
  | 'unpaired'
  | 'connecting'
  | 'connected'
  | 'unreachable'
  | 'disconnected'

export interface HomeKindInput {
  /** The desktop revoked this phone and the person has not moved on yet. */
  revoked: boolean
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
  // Ahead of everything: by now the record is gone, or another paired
  // desktop has taken over, and either would hide what happened.
  if (input.revoked) return 'revoked'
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

/**
 * The desktop's own word: its Companion dialog revokes a phone. `nextDesk`
 * is another paired desktop that is now active, if there is one.
 */
export function revokedCopy(
  desk: string,
  nextDesk: string | null,
): { title: string; body: string; pair: string; dismiss: string } {
  return {
    title: 'Access revoked on the desktop',
    body: `${desk} revoked this phone's access. To use it again, pair this phone with a new code.`,
    pair: 'Scan QR to pair',
    dismiss: nextDesk ? `Continue with ${nextDesk}` : 'Dismiss',
  }
}
