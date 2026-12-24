import { homeDir } from '@tauri-apps/api/path'
import { atom } from 'nanostores'

/**
 * The user's home directory, so a path can be shown the way they write it.
 *
 * Resolved once at startup rather than per render: it cannot change while
 * the app is running, and the only thing reading it is cosmetic. Undefined
 * until it resolves, and if it never does the surfaces that use it show a
 * full path instead of a shortened one, which is worse to read and still
 * correct.
 */
export const $homeDir = atom<string | undefined>(undefined)

export async function initHomeDir(): Promise<void> {
  try {
    $homeDir.set((await homeDir()).replace(/\/$/, ''))
  } catch {
    // A platform that will not say has no `~` to substitute.
  }
}
