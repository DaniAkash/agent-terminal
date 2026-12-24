import { mock } from 'bun:test'

mock.module('@/modules/ipc/commands', () => ({
  IPC: {
    saveProjects: mock(() => Promise.resolve()),
    closeTab: mock(() => Promise.resolve()),
  },
}))

import { beforeEach, describe, expect, test } from 'bun:test'
import { $activeProjectId, $activeTabId } from '@/modules/stores/$navigation'
import { $projects } from '@/modules/stores/$projects'
import { $tabMeta } from '@/modules/stores/$tabMeta'
import { $tabMoveAnnouncement } from '@/modules/stores/$tabMoveAnnouncement'
import {
  type DropTarget,
  landingFor,
} from '@/modules/tab-move/drop-target.helpers'
import {
  moveTabAndAnnounce,
  targetAnnouncement,
} from '@/modules/tab-move/move-announce'
import type { Project } from '@/screens/workspace/workspace.types'

const tabs = (...ids: string[]) => ids.map((id) => ({ id, label: id, cmd: '' }))
const seed: Project[] = [
  { id: 'a', name: 'Aye', path: '', tabs: tabs('shell', 'dev') },
  { id: 'b', name: 'Bee', path: '', tabs: tabs('shell') },
]

beforeEach(() => {
  $projects.set(seed)
  $tabMeta.set({})
  $activeProjectId.set('a')
  $activeTabId.set({ a: 'shell' })
  $tabMoveAnnouncement.set(null)
})

describe('what a screen reader hears', () => {
  const dev = { projectId: 'a', tabId: 'dev' }

  test('over another project, the place the tab would take', () => {
    expect(
      targetAnnouncement(seed, dev, { kind: 'project', projectId: 'b' }, 'dev'),
    ).toBe('dev is over Bee, position 2 of 2')
  })

  test('over nothing, that it would not land', () => {
    expect(targetAnnouncement(seed, dev, null, 'dev')).toBe(
      'dev is not over a project',
    )
  })

  test('back over its own slot, the place it already has', () => {
    expect(targetAnnouncement(seed, dev, { kind: 'stay' }, 'dev')).toBe(
      'dev is over Aye, position 2 of 2',
    )
  })
})

describe('moveTabAndAnnounce', () => {
  test('a move says where the tab ended up and hands back its runtime key', () => {
    const key = moveTabAndAnnounce({ projectId: 'a', tabId: 'shell' }, 'b', 0)
    expect(key).toBe('a:shell')
    expect($tabMoveAnnouncement.get()?.text).toBe(
      'Moved shell to Bee, position 1 of 2',
    )
  })

  test('the label read out is the one the row shows', () => {
    $tabMeta.set({ 'a:dev': { status: 'idle', type: 'shell', cwd: '/w/api' } })
    moveTabAndAnnounce({ projectId: 'a', tabId: 'dev' }, 'b')
    expect($tabMoveAnnouncement.get()?.text).toBe(
      'Moved /api to Bee, position 2 of 2',
    )
  })

  test('within its own project it reorders and says so', () => {
    moveTabAndAnnounce({ projectId: 'a', tabId: 'shell' }, 'a', 1)
    expect($projects.get()[0]?.tabs.map((t) => t.id)).toEqual(['dev', 'shell'])
    expect($tabMoveAnnouncement.get()?.text).toBe(
      'Moved shell to Aye, position 2 of 2',
    )
  })

  test('a move to where it already is changes nothing', () => {
    expect(moveTabAndAnnounce({ projectId: 'a', tabId: 'dev' }, 'a', 1)).toBe(
      null,
    )
    expect($tabMoveAnnouncement.get()).toBeNull()
  })
})

describe('a drop names the place the moved tab ends at', () => {
  const three: Project[] = [
    { id: 'a', name: 'Aye', path: '', tabs: tabs('one', 'two', 'three') },
    { id: 'b', name: 'Bee', path: '', tabs: tabs('x', 'y') },
  ]

  /** The path a drag takes on drop: the target's landing, then the move. */
  function drop(projectId: string, tabId: string, target: DropTarget) {
    $projects.set(three)
    const dragged = { projectId, tabId }
    const landing = landingFor($projects.get(), dragged, target)
    if (landing)
      moveTabAndAnnounce(dragged, landing.toProjectId, landing.toIndex)
    return $tabMoveAnnouncement.get()?.text
  }

  const line = (
    projectId: string,
    tabId: string,
    edge: 'before' | 'after',
  ): DropTarget => ({ kind: 'line', projectId, tabId, edge })

  test('last to first within a project', () => {
    expect(drop('a', 'three', line('a', 'one', 'before'))).toBe(
      'Moved three to Aye, position 1 of 3',
    )
  })

  test('first to last within a project', () => {
    expect(drop('a', 'one', line('a', 'three', 'after'))).toBe(
      'Moved one to Aye, position 3 of 3',
    )
  })

  test('first to the middle within a project', () => {
    expect(drop('a', 'one', line('a', 'two', 'after'))).toBe(
      'Moved one to Aye, position 2 of 3',
    )
  })

  test('to the top of another project', () => {
    expect(drop('a', 'three', line('b', 'x', 'before'))).toBe(
      'Moved three to Bee, position 1 of 3',
    )
  })

  test('to the bottom of another project', () => {
    expect(drop('a', 'one', line('b', 'y', 'after'))).toBe(
      'Moved one to Bee, position 3 of 3',
    )
  })

  test('onto another project row, at its end', () => {
    expect(drop('a', 'two', { kind: 'project', projectId: 'b' })).toBe(
      'Moved two to Bee, position 3 of 3',
    )
  })
})
