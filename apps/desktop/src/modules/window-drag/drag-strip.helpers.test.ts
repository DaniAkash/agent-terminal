import { describe, expect, test } from 'bun:test'
import { TITLE_STRIP_HEIGHT } from '@/constants/layout'
import {
  dragStripHeight,
  topStripHeight,
} from '@/modules/window-drag/drag-strip.helpers'

function rowsFor(columnHeight: number, strip: number, rowHeight: number) {
  return Math.floor((columnHeight - strip - 2) / rowHeight)
}

describe('dragStripHeight', () => {
  test('takes the leftover below the last row', () => {
    expect(dragStripHeight(792, 17, 20, 2)).toBe(24)
  })

  test('keeps the row count the minimum strip would give', () => {
    for (const rowHeight of [14, 16.8, 17, 19.2, 21.5, 33.6]) {
      for (let column = 200; column <= 1600; column += 7) {
        const strip = dragStripHeight(column, rowHeight, 20, 2)
        expect(rowsFor(column, strip, rowHeight)).toBe(
          rowsFor(column, 20, rowHeight),
        )
        expect(strip).toBeGreaterThanOrEqual(20)
        expect(strip).toBeLessThan(20 + rowHeight)
      }
    }
  })

  test('falls back to the minimum before a terminal has measured its rows', () => {
    expect(dragStripHeight(792, 0, 20, 2)).toBe(20)
  })

  test('falls back to the minimum when there is no room for a row', () => {
    expect(dragStripHeight(15, 17, 20, 2)).toBe(20)
  })
})

describe('topStripHeight', () => {
  test('with the sidebar shown it is the drag band that takes the leftover', () => {
    for (const column of [480, 792, 1013]) {
      expect(topStripHeight(true, column, 17)).toBe(
        dragStripHeight(column, 17, 20, 2),
      )
    }
  })

  test('with the sidebar hidden only a small gap sits under the title bar', () => {
    for (const rowHeight of [14, 16.8, 17, 19.2, 21.5, 33.6]) {
      for (let column = 200; column <= 1600; column += 7) {
        const strip = topStripHeight(false, column, rowHeight)
        const gap = strip - TITLE_STRIP_HEIGHT
        expect(gap).toBeGreaterThanOrEqual(0)
        expect(gap).toBeLessThanOrEqual(10)
        expect(rowsFor(column, strip, rowHeight)).toBeGreaterThanOrEqual(
          rowsFor(column, TITLE_STRIP_HEIGHT + 10, rowHeight),
        )
      }
    }
  })
})
