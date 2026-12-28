import { describe, expect, test } from 'bun:test'
import {
  isSelectAll,
  selectAllOwner,
} from '@/modules/select-all/select-all.helpers'

const key = (over: Partial<KeyboardEvent>) => ({
  key: 'a',
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  ...over,
})

describe('isSelectAll', () => {
  test('is ⌘A on macOS and Ctrl+A elsewhere', () => {
    expect(isSelectAll(key({ metaKey: true }), true)).toBe(true)
    expect(isSelectAll(key({ ctrlKey: true }), true)).toBe(false)
    expect(isSelectAll(key({ ctrlKey: true }), false)).toBe(true)
    expect(isSelectAll(key({ metaKey: true }), false)).toBe(false)
  })

  test('ignores other keys and extra modifiers', () => {
    expect(isSelectAll(key({ metaKey: true, key: 'c' }), true)).toBe(false)
    expect(isSelectAll(key({ metaKey: true, shiftKey: true }), true)).toBe(
      false,
    )
    expect(isSelectAll(key({ metaKey: true, altKey: true }), true)).toBe(false)
    expect(isSelectAll(key({ metaKey: true, key: 'A' }), true)).toBe(true)
  })
})

describe('selectAllOwner', () => {
  const element = (matches: string[]) => ({
    closest: (selector: string) =>
      selector.split(',').some((s) => matches.includes(s.trim())) ? {} : null,
  })
  const chrome = element([])

  test('fields keep their own select all', () => {
    expect(selectAllOwner(element(['input']), null)).toBe('field')
    expect(selectAllOwner(element(['textarea']), null)).toBe('field')
    expect(
      selectAllOwner(
        element(['[contenteditable]:not([contenteditable="false"])']),
        null,
      ),
    ).toBe('field')
  })

  test('the terminal owns it, even through its own textarea', () => {
    expect(selectAllOwner(element(['.wterm']), null)).toBe('terminal')
    expect(selectAllOwner(element(['.wterm', 'textarea']), null)).toBe(
      'terminal',
    )
  })

  test('falls back to the focused element when the target is chrome', () => {
    expect(selectAllOwner(chrome, element(['input']))).toBe('field')
    expect(selectAllOwner(null, element(['.wterm']))).toBe('terminal')
  })

  test('chrome has no owner, so neither the guard nor the hotkey acts', () => {
    expect(selectAllOwner(chrome, chrome)).toBe(null)
    expect(selectAllOwner(chrome, null)).toBe(null)
    expect(selectAllOwner(null, null)).toBe(null)
    expect(selectAllOwner({}, {})).toBe(null)
  })
})
