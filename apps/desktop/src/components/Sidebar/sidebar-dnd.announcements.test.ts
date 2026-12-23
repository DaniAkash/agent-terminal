import { mock } from 'bun:test'

mock.module('@/modules/ipc/commands', () => ({
  IPC: {
    saveProjects: mock(() => Promise.resolve()),
    closeTab: mock(() => Promise.resolve()),
  },
}))

import { beforeEach, describe, expect, test } from 'bun:test'
import type { Active, Over } from '@dnd-kit/core'
import { PROJECT_ANNOUNCEMENTS } from '@/components/Sidebar/sidebar-dnd.announcements'
import { projectDndId } from '@/components/Sidebar/sidebar-dnd.helpers'
import { $projects, reorderProjects } from '@/modules/stores/$projects'
import type { DragItem } from '@/modules/tab-move/drop-target.helpers'
import type { Project } from '@/screens/workspace/workspace.types'

const project = (id: string): Project => ({ id, name: id, path: '', tabs: [] })
const rect = { width: 0, height: 0, top: 0, left: 0, right: 0, bottom: 0 }

function activeProject(id: string): Active {
  const current: DragItem = { type: 'project', projectId: id }
  return {
    id: projectDndId(id),
    data: { current },
    rect: { current: { initial: null, translated: null } },
  }
}

function overItem(id: string, current: DragItem): Over {
  return { id, rect, disabled: false, data: { current } }
}

const overProject = (id: string) =>
  overItem(projectDndId(id), { type: 'project', projectId: id })

/** What dnd-kit does on a drop: the app's handler first, then the text. */
function drop(dragged: string, onto: string) {
  const all = $projects.get()
  reorderProjects(
    all.findIndex((p) => p.id === dragged),
    all.findIndex((p) => p.id === onto),
  )
  return PROJECT_ANNOUNCEMENTS.onDragEnd({
    active: activeProject(dragged),
    over: overProject(onto),
  })
}

beforeEach(() => {
  $projects.set([project('alpha'), project('beta'), project('gamma')])
})

describe('what a screen reader hears when a project is dropped', () => {
  test('moved to the top, it is first', () => {
    expect(drop('gamma', 'alpha')).toBe('Moved gamma to position 1 of 3')
  })

  test('moved to the bottom, it is last', () => {
    expect(drop('alpha', 'gamma')).toBe('Moved alpha to position 3 of 3')
  })

  test('moved one place down, it takes that place', () => {
    expect(drop('alpha', 'beta')).toBe('Moved alpha to position 2 of 3')
  })

  test('there and back again, each drop names its own place', () => {
    expect(drop('gamma', 'alpha')).toBe('Moved gamma to position 1 of 3')
    expect(drop('gamma', 'beta')).toBe('Moved gamma to position 3 of 3')
  })

  test('dropped on itself, it was not moved', () => {
    expect(
      PROJECT_ANNOUNCEMENTS.onDragEnd({
        active: activeProject('beta'),
        over: overProject('beta'),
      }),
    ).toBe('beta was not moved')
  })

  test('dropped on nothing, it was not moved', () => {
    expect(
      PROJECT_ANNOUNCEMENTS.onDragEnd({
        active: activeProject('beta'),
        over: null,
      }),
    ).toBe('beta was not moved')
  })

  test('a tab drop is left to the tab announcer', () => {
    const tab: Active = {
      id: 'tab:alpha:shell',
      data: { current: { type: 'tab', projectId: 'alpha', tabId: 'shell' } },
      rect: { current: { initial: null, translated: null } },
    }
    expect(
      PROJECT_ANNOUNCEMENTS.onDragEnd({
        active: tab,
        over: overProject('beta'),
      }),
    ).toBeUndefined()
  })
})
