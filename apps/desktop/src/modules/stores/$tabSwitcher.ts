import { atom } from 'nanostores'

/**
 * Whether the ⌘P tab switcher is open. A store rather than component state
 * so the hidden-sidebar title strip can open it from its tab label.
 */
export const $tabSwitcherOpen = atom<boolean>(false)

export function setTabSwitcherOpen(open: boolean) {
  $tabSwitcherOpen.set(open)
}

export function toggleTabSwitcher() {
  $tabSwitcherOpen.set(!$tabSwitcherOpen.get())
}
