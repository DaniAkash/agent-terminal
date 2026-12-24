import { describe, expect, test } from 'bun:test'
import {
  dropTargetFor,
  edgeOf,
  landingFor,
} from '@/modules/tab-move/drop-target.helpers'
import type { Project } from '@/screens/workspace/workspace.types'

const tabs = (...ids: string[]) => ids.map((id) => ({ id, label: id, cmd: '' }))
const projects: Project[] = [
  { id: 'a', name: 'A', path: '', tabs: tabs('one', 'two', 'three') },
  { id: 'b', name: 'B', path: '', tabs: tabs('x', 'y') },
]
const two = { projectId: 'a', tabId: 'two' }
const overTab = (projectId: string, tabId: string) =>
  ({ type: 'tab', projectId, tabId }) as const
const land = (
  over: Parameters<typeof dropTargetFor>[2],
  edge: Parameters<typeof dropTargetFor>[3],
) => landingFor(projects, two, dropTargetFor(projects, two, over, edge))

describe('where a dragged tab lands', () => {
  test('over nothing that takes a tab, the drop is invalid', () => {
    expect(dropTargetFor(projects, two, null, 'before')).toBeNull()
    expect(
      dropTargetFor(projects, two, { type: 'project', projectId: 'b' }, 'at'),
    ).toBeNull()
  })

  test('a project row takes it at the end; its own project row is a no-op', () => {
    expect(land({ type: 'into', projectId: 'b' }, 'at')).toEqual({
      toProjectId: 'b',
      toIndex: 2,
      position: 3,
      total: 3,
    })
    expect(
      dropTargetFor(projects, two, { type: 'into', projectId: 'a' }, 'at'),
    ).toEqual({ kind: 'stay' })
  })

  test('in another project, the line goes on the half the tab is over', () => {
    expect(land(overTab('b', 'x'), 'before')).toMatchObject({
      toIndex: 0,
      position: 1,
      total: 3,
    })
    expect(land(overTab('b', 'y'), 'after')).toMatchObject({ toIndex: 2 })
    // A keyboard drag lines up on a row and takes its slot.
    expect(land(overTab('b', 'y'), 'at')).toMatchObject({ toIndex: 1 })
  })

  test('within its project it reorders, counted without itself', () => {
    expect(land(overTab('a', 'three'), 'after')).toEqual({
      toProjectId: 'a',
      toIndex: 2,
      position: 3,
      total: 3,
    })
    expect(land(overTab('a', 'one'), 'before')).toMatchObject({ toIndex: 0 })
    expect(land(overTab('a', 'three'), 'at')).toMatchObject({ toIndex: 2 })
  })

  test('a drop that would leave it where it is draws nothing', () => {
    expect(dropTargetFor(projects, two, overTab('a', 'two'), 'after')).toEqual({
      kind: 'stay',
    })
    // Just after `one` or just before `three` is the slot it already has.
    expect(dropTargetFor(projects, two, overTab('a', 'one'), 'after')).toEqual({
      kind: 'stay',
    })
    expect(
      dropTargetFor(projects, two, overTab('a', 'three'), 'before'),
    ).toEqual({ kind: 'stay' })
    expect(landingFor(projects, two, { kind: 'stay' })).toBeNull()
  })
})

describe('edgeOf', () => {
  test('halves, with rows lined up counting as on the row', () => {
    expect(edgeOf(10, 20)).toBe('before')
    expect(edgeOf(30, 20)).toBe('after')
    expect(edgeOf(21, 20)).toBe('at')
  })
})
