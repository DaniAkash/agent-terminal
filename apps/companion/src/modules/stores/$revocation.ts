import { atom } from 'nanostores'

/**
 * The desktop that revoked this phone, kept after its record is deleted so
 * Home can say what happened instead of dropping to the first-run screen
 * as if the phone had never paired.
 */
export const $revocation = atom<{ deviceId: string; desk: string } | null>(null)

export function noteRevocation(deviceId: string, desk: string): void {
  $revocation.set({ deviceId, desk })
}

export function clearRevocation(): void {
  $revocation.set(null)
}
