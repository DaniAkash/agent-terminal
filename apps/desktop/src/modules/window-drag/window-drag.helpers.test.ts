import { describe, expect, test } from 'bun:test'
import {
  type DragPathElement,
  isDragRegionPress,
} from '@/modules/window-drag/window-drag.helpers'

function el(
  tagName: string,
  attrs: Record<string, string> = {},
): DragPathElement {
  return {
    tagName,
    getAttribute: (name) => attrs[name] ?? null,
    hasAttribute: (name) => name in attrs,
  }
}

const region = (value = '') => el('DIV', { 'data-tauri-drag-region': value })

describe('isDragRegionPress', () => {
  test('a press on a bare drag region drags', () => {
    const target = region()
    expect(isDragRegionPress([target, el('DIV'), el('BODY')])).toBe(true)
  })

  test('"true" counts like a bare attribute', () => {
    expect(isDragRegionPress([region('true'), el('BODY')])).toBe(true)
  })

  test('a bare region does not cover its children', () => {
    expect(isDragRegionPress([el('SPAN'), region(), el('BODY')])).toBe(false)
  })

  test('a deep region covers its children', () => {
    expect(isDragRegionPress([el('SPAN'), region('deep'), el('BODY')])).toBe(
      true,
    )
  })

  test('a button inside a deep region does not drag', () => {
    expect(isDragRegionPress([el('SVG'), el('BUTTON'), region('deep')])).toBe(
      false,
    )
  })

  test('an element with an interactive role does not drag', () => {
    expect(
      isDragRegionPress([el('DIV', { role: 'menuitem' }), region('deep')]),
    ).toBe(false)
  })

  test('a focusable element does not drag, but tabindex -1 does', () => {
    expect(
      isDragRegionPress([el('DIV', { tabindex: '0' }), region('deep')]),
    ).toBe(false)
    expect(
      isDragRegionPress([el('DIV', { tabindex: '-1' }), region('deep')]),
    ).toBe(true)
  })

  test('"false" blocks dragging for the subtree', () => {
    expect(
      isDragRegionPress([el('SPAN'), region('false'), region('deep')]),
    ).toBe(false)
  })

  test('a clickable element that is itself a drag region drags', () => {
    const button = el('BUTTON', { 'data-tauri-drag-region': '' })
    expect(isDragRegionPress([button, el('BODY')])).toBe(true)
  })

  test('non-element entries in the path are skipped', () => {
    const target = region()
    expect(isDragRegionPress([target, {}, 'document', null])).toBe(true)
    expect(isDragRegionPress([{}, 'window'])).toBe(false)
  })
})
