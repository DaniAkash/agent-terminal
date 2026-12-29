import { mock } from 'bun:test'

const saveProjects = mock((_projects: unknown) => Promise.resolve())
mock.module('@/modules/ipc/commands', () => ({
  IPC: { saveProjects, closeTab: mock(() => Promise.resolve()) },
}))

import { beforeEach, describe, expect, test } from 'bun:test'
import {
  $projects,
  addProject,
  addTab,
  reorderProjects,
  reorderTabs,
  saveProjectsForRestart,
  updateTabCwd,
} from '@/modules/stores/$projects'
import { makeTabKey } from '@/screens/workspace/workspace.helpers'

const tab = (id: string) => ({ id, label: id, cmd: '' })

beforeEach(() => {
  saveProjects.mockClear()
  $projects.set([
    { id: 'p1', name: 'one', path: '', tabs: [tab('a'), tab('b'), tab('c')] },
    { id: 'p2', name: 'two', path: '', tabs: [] },
    { id: 'p3', name: 'three', path: '', tabs: [] },
  ])
})

describe('ordering without pins', () => {
  test('a tab moves to any position in its project', () => {
    reorderTabs('p1', 2, 0)
    expect($projects.get()[0]?.tabs.map((t) => t.id)).toEqual(['c', 'a', 'b'])
  })

  test('a project moves to any position, which is also its Cmd+N order', () => {
    reorderProjects(2, 0)
    expect($projects.get().map((p) => p.id)).toEqual(['p3', 'p1', 'p2'])
  })

  test('new tabs and projects append and never write a pinned field', () => {
    addTab('p2')
    addProject()

    expect($projects.get()[1]?.tabs).toHaveLength(1)
    expect($projects.get().at(-1)?.name).toBe('Project 4')
    expect(saveProjects).toHaveBeenCalledTimes(2)
    expect(JSON.stringify(saveProjects.mock.calls)).not.toContain('pinned')
  })
})

test('waits for older writes before saving current tab state for restart', async () => {
  const olderWrite = Promise.withResolvers<void>()
  saveProjects.mockReturnValueOnce(olderWrite.promise)
  reorderTabs('p1', 2, 0)
  const saving = saveProjectsForRestart()
  updateTabCwd(makeTabKey('p1', 'a'), '/tmp/latest')
  expect(saveProjects).toHaveBeenCalledTimes(2)

  olderWrite.resolve()
  await saving

  expect(saveProjects).toHaveBeenCalledTimes(3)
  expect(saveProjects).toHaveBeenLastCalledWith($projects.get())
  expect($projects.get()[0]?.tabs.find((t) => t.id === 'a')?.lastCwd).toBe(
    '/tmp/latest',
  )
})
