/** The parts of an element the drag-region test reads. */
export type DragPathElement = {
  tagName: string
  getAttribute: (name: string) => string | null
  hasAttribute: (name: string) => boolean
}

const DRAG_REGION_ATTR = 'data-tauri-drag-region'

const CLICKABLE_TAGS = new Set([
  'A',
  'BUTTON',
  'INPUT',
  'SELECT',
  'TEXTAREA',
  'LABEL',
  'SUMMARY',
])

const INTERACTIVE_ROLES = new Set([
  'button',
  'link',
  'menuitem',
  'tab',
  'checkbox',
  'radio',
  'switch',
  'option',
])

function isClickable(el: DragPathElement): boolean {
  const editable = el.getAttribute('contenteditable')
  const tabindex = el.getAttribute('tabindex')
  const role = el.getAttribute('role')
  return (
    CLICKABLE_TAGS.has(el.tagName) ||
    (editable !== null && editable !== 'false') ||
    (tabindex !== null && tabindex !== '-1') ||
    (role !== null && INTERACTIVE_ROLES.has(role))
  )
}

function isElement(value: unknown): value is DragPathElement {
  return (
    typeof value === 'object' &&
    value !== null &&
    'tagName' in value &&
    'getAttribute' in value &&
    'hasAttribute' in value
  )
}

/**
 * Whether a press with this composed path lands on a window drag region, by
 * the same rules as Tauri's own drag script: a bare or "true" attribute only
 * counts on the pressed element itself, "deep" covers its subtree, "false"
 * blocks, and a clickable element without the attribute blocks.
 */
export function isDragRegionPress(path: readonly unknown[]): boolean {
  const pressed = path[0]
  for (const el of path) {
    if (!isElement(el)) continue
    const attr = el.getAttribute(DRAG_REGION_ATTR)
    if (attr === null) {
      if (isClickable(el)) return false
      continue
    }
    if (attr === 'false') return false
    if (attr === 'deep') return true
    if (attr === '' || attr === 'true') return el === pressed
  }
  return false
}
