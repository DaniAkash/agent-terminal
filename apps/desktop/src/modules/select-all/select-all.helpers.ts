// Places where ⌘A keeps its usual meaning: fields select their own text and
// the terminal selects its scrollback.
const OWNS_SELECT_ALL =
  'input, textarea, [contenteditable]:not([contenteditable="false"]), .wterm'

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

export function ownsSelectAll(target: unknown): boolean {
  if (!target || typeof (target as Closest).closest !== 'function') return false
  return (target as Closest).closest(OWNS_SELECT_ALL) != null
}
