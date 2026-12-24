import { describe, expect, test } from 'bun:test'
import {
  isSelectAll,
  ownsSelectAll,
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

describe('ownsSelectAll', () => {
  const element = (matches: string[]) => ({
    closest: (selector: string) =>
      selector.split(',').some((s) => matches.includes(s.trim())) ? {} : null,
  })

  test('fields and the terminal keep select all', () => {
    expect(ownsSelectAll(element(['input']))).toBe(true)
    expect(ownsSelectAll(element(['textarea']))).toBe(true)
    expect(ownsSelectAll(element(['.wterm']))).toBe(true)
  })

  test('chrome does not', () => {
    expect(ownsSelectAll(element([]))).toBe(false)
    expect(ownsSelectAll(null)).toBe(false)
    expect(ownsSelectAll({})).toBe(false)
  })
})
