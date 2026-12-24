import { describe, expect, test } from 'bun:test'
import {
  type Active,
  type ClientRect,
  closestCenter,
  type DroppableContainer,
} from '@dnd-kit/core'
import {
  moveFocusTarget,
  overOf,
  tabDndId,
} from '@/components/Sidebar/sidebar-dnd.helpers'
import type { DragItem } from '@/modules/tab-move/drop-target.helpers'
import type { Project } from '@/screens/workspace/workspace.types'

const ROW = 26

const rowAt = (index: number): ClientRect => ({
  top: index * ROW,
  bottom: (index + 1) * ROW,
  left: 0,
  right: 200,
  width: 200,
  height: ROW,
})

function tabRow(tabId: string, index: number): DroppableContainer {
  const current: DragItem = { type: 'tab', projectId: 'p', tabId }
  return {
    id: tabDndId('p', tabId),
    key: tabDndId('p', tabId),
    data: { current },
    disabled: false,
    node: { current: null },
    rect: { current: rowAt(index) },
  }
}

const rows = [tabRow('one', 0), tabRow('two', 1), tabRow('three', 2)]
const active: Active = {
  id: tabDndId('p', 'two'),
  data: { current: { type: 'tab', projectId: 'p', tabId: 'two' } },
  rect: { current: { initial: null, translated: null } },
}

/** dnd-kit's own collision pass for a keyboard drag lined up on a row. */
function collisionsWithDragOn(index: number) {
  return closestCenter({
    active,
    collisionRect: rowAt(index),
    droppableRects: new Map(
      rows.map((r) => [r.id, r.rect.current as ClientRect]),
    ),
    droppableContainers: rows,
    pointerCoordinates: null,
  })
}

describe('what a drag is over', () => {
  test('one key down from the lift, it is over the next row, not its own', () => {
    expect(overOf(collisionsWithDragOn(2))).toEqual({
      item: { type: 'tab', projectId: 'p', tabId: 'three' },
      rect: rowAt(2),
    })
  })

  test('one key up, it is over the row above', () => {
    expect(overOf(collisionsWithDragOn(0))?.item).toEqual({
      type: 'tab',
      projectId: 'p',
      tabId: 'one',
    })
  })

  test('with nothing under it, or an unmeasured row, it is over nothing', () => {
    expect(overOf(null)).toBeNull()
    expect(overOf([])).toBeNull()
    const unmeasured = { ...tabRow('one', 0), rect: { current: null } }
    expect(
      overOf([{ id: unmeasured.id, data: { droppableContainer: unmeasured } }]),
    ).toBeNull()
  })
})

describe('moveFocusTarget', () => {
  const moved = {
    id: 'shell-x1',
    label: 'shell',
    cmd: '',
    runtimeKey: 'a:shell',
  }
  const project = (isExpanded?: boolean): Project[] => [
    { id: 'a', name: 'a', path: '', tabs: [] },
    { id: 'b', name: 'b', path: '', tabs: [moved], isExpanded },
  ]

  test('focuses the moved row when its new project is open', () => {
    expect(moveFocusTarget(project(true), 'a:shell')).toEqual({
      kind: 'tab',
      runtimeKey: 'a:shell',
    })
  })

  test('treats a project without the field as open', () => {
    expect(moveFocusTarget(project(undefined), 'a:shell')?.kind).toBe('tab')
  })

  test('focuses the project row when the new project stayed collapsed', () => {
    expect(moveFocusTarget(project(false), 'a:shell')).toEqual({
      kind: 'project',
      projectId: 'b',
    })
  })

  test('has nothing to focus once the tab is gone', () => {
    expect(moveFocusTarget(project(true), 'a:missing')).toBeNull()
  })
})
