import { atom } from 'nanostores'

/**
 * The latest sentence for the sidebar's polite live region. `n` changes on
 * every announcement so the same sentence twice is still read twice.
 */
export const $tabMoveAnnouncement = atom<{ text: string; n: number } | null>(
  null,
)

export function announce(text: string): void {
  $tabMoveAnnouncement.set({
    text,
    n: ($tabMoveAnnouncement.get()?.n ?? 0) + 1,
  })
}
