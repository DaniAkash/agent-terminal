import { atom } from 'nanostores'

/**
 * Runtime keys of the tabs whose terminal is being opened right now: the
 * resume claim and the spawn are in flight. A tab in here cannot be moved,
 * because the open was started for the place the tab had.
 */
export const $openingTabs = atom<ReadonlySet<string>>(new Set())

export function markOpening(tabKey: string): void {
  $openingTabs.set(new Set([...$openingTabs.get(), tabKey]))
}

export function markOpened(tabKey: string): void {
  const next = new Set($openingTabs.get())
  next.delete(tabKey)
  $openingTabs.set(next)
}
