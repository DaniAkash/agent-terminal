// The terminal is checked first: its own input is a textarea inside `.wterm`.
const TERMINAL = '.wterm'
const FIELD =
  'input, textarea, [contenteditable]:not([contenteditable="false"])'

/** Who answers ⌘A: the terminal selects its scrollback, a field its own text, nothing else does. */
export type SelectAllOwner = 'terminal' | 'field' | null

interface Closest {
  closest(selector: string): unknown
}

export function isSelectAll(
  e: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>,
  isMac: boolean,
): boolean {
  if (e.altKey || e.shiftKey || e.key.toLowerCase() !== 'a') return false
  return isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey
}

function ownerOf(node: unknown): SelectAllOwner {
  if (!node || typeof (node as Closest).closest !== 'function') return null
  const el = node as Closest
  if (el.closest(TERMINAL) != null) return 'terminal'
  if (el.closest(FIELD) != null) return 'field'
  return null
}

export function selectAllOwner(
  target: unknown,
  activeElement: unknown,
): SelectAllOwner {
  return ownerOf(target) ?? ownerOf(activeElement)
}
