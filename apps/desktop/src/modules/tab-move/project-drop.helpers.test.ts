import { describe, expect, test } from 'bun:test'
import {
  projectDropAnnouncement,
  projectTargetAnnouncement,
} from '@/modules/tab-move/project-announce'
import {
  projectDropTargetFor,
  projectEdgeOf,
  projectLandingFor,
} from '@/modules/tab-move/project-drop.helpers'
import type { Project } from '@/screens/workspace/workspace.types'

const project = (id: string): Project => ({ id, name: id, path: '', tabs: [] })
const projects = [project('alpha'), project('beta'), project('gamma')]

describe('which side of a project the pointer is on', () => {
  test('the top half of the header row is before it', () => {
    expect(projectEdgeOf(105, 100, 26)).toBe('before')
  })

  test('the lower half of the header row is after it', () => {
    expect(projectEdgeOf(120, 100, 26)).toBe('after')
  })

  test('its tab rows below the header are after it', () => {
    expect(projectEdgeOf(180, 100, 26)).toBe('after')
  })
})

describe('where a dragged project would land', () => {
  test('nothing under it is an invalid drop', () => {
    expect(projectDropTargetFor(projects, 'alpha', null, 'before')).toBeNull()
  })

  test('over its own slot it stays', () => {
    expect(projectDropTargetFor(projects, 'beta', 'beta', 'after')).toEqual({
      kind: 'stay',
    })
  })

  test('before the first project draws a line there', () => {
    expect(projectDropTargetFor(projects, 'gamma', 'alpha', 'before')).toEqual({
      kind: 'line',
      projectId: 'alpha',
      edge: 'before',
    })
  })

  test('after the last project draws a line there', () => {
    expect(projectDropTargetFor(projects, 'alpha', 'gamma', 'after')).toEqual({
      kind: 'line',
      projectId: 'gamma',
      edge: 'after',
    })
  })

  test('a line next to its own slot is a no-op, so it stays', () => {
    expect(projectDropTargetFor(projects, 'beta', 'alpha', 'after')).toEqual({
      kind: 'stay',
    })
    expect(projectDropTargetFor(projects, 'beta', 'gamma', 'before')).toEqual({
      kind: 'stay',
    })
  })

  test('a keyboard drag lined up on a project takes its slot', () => {
    expect(projectDropTargetFor(projects, 'alpha', 'beta', 'at')).toEqual({
      kind: 'line',
      projectId: 'beta',
      edge: 'after',
    })
    expect(projectDropTargetFor(projects, 'gamma', 'beta', 'at')).toEqual({
      kind: 'line',
      projectId: 'beta',
      edge: 'before',
    })
  })

  test('an unknown project under it is an invalid drop', () => {
    expect(projectDropTargetFor(projects, 'alpha', 'nope', 'at')).toBeNull()
  })
})

describe('the reorder a drop means', () => {
  test('to the top', () => {
    expect(
      projectLandingFor(projects, 'gamma', {
        kind: 'line',
        projectId: 'alpha',
        edge: 'before',
      }),
    ).toEqual({ fromIndex: 2, toIndex: 0, position: 1, total: 3 })
  })

  test('to the bottom', () => {
    expect(
      projectLandingFor(projects, 'alpha', {
        kind: 'line',
        projectId: 'gamma',
        edge: 'after',
      }),
    ).toEqual({ fromIndex: 0, toIndex: 2, position: 3, total: 3 })
  })

  test('staying or no target means no reorder', () => {
    expect(projectLandingFor(projects, 'alpha', { kind: 'stay' })).toBeNull()
    expect(projectLandingFor(projects, 'alpha', null)).toBeNull()
  })
})

describe('what a screen reader hears for a project drag', () => {
  test('carried over a new place, it names that place', () => {
    expect(
      projectTargetAnnouncement(projects, 'gamma', {
        kind: 'line',
        projectId: 'alpha',
        edge: 'before',
      }),
    ).toBe('gamma is over position 1 of 3')
  })

  test('carried over its own slot, it names where it already is', () => {
    expect(projectTargetAnnouncement(projects, 'beta', { kind: 'stay' })).toBe(
      'beta is over position 2 of 3',
    )
  })

  test('carried off the list, it says so', () => {
    expect(projectTargetAnnouncement(projects, 'beta', null)).toBe(
      'beta is not over the project list',
    )
  })

  test('dropped in a new place, it names the place it lands at', () => {
    expect(
      projectDropAnnouncement(projects, 'alpha', {
        kind: 'line',
        projectId: 'gamma',
        edge: 'after',
      }),
    ).toBe('Moved alpha to position 3 of 3')
  })

  test('dropped where it was, or nowhere, it was not moved', () => {
    expect(projectDropAnnouncement(projects, 'beta', { kind: 'stay' })).toBe(
      'beta was not moved',
    )
    expect(projectDropAnnouncement(projects, 'beta', null)).toBe(
      'beta was not moved',
    )
  })
})
