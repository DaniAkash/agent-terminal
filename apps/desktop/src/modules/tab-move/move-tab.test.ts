import { mock } from 'bun:test'

const closeTab = mock((_key: string) => Promise.resolve())
mock.module('@/modules/ipc/commands', () => ({
  IPC: { saveProjects: mock(() => Promise.resolve()), closeTab },
}))

import { beforeEach, describe, expect, spyOn, test } from 'bun:test'
import { toSessionNodes } from '@/components/Sidebar/sidebar.helpers'
import { projectRecords } from '@/modules/resume/restore'
import { $activeTabKey } from '@/modules/stores/$activeTerminal'
import {
  $activeProjectId,
  $activeTabId,
  moveTabToProject,
} from '@/modules/stores/$navigation'
import {
  $projects,
  addTab,
  removeTab,
  updateTabCwd,
  updateTabResume,
} from '@/modules/stores/$projects'
import { $tabMeta, updateTabMeta } from '@/modules/stores/$tabMeta'
import {
  $tabRecency,
  $tabRecencyTimes,
  bumpTabRecency,
} from '@/modules/stores/$tabRecency'
import type { Project, Tab } from '@/screens/workspace/workspace.types'

const tab = (id: string, extra: Partial<Tab> = {}): Tab => ({
  id,
  label: id,
  cmd: '',
  ...extra,
})

const RECORD = { program: 'claude', cwd: '/work/a', recordedAt: 10 }

function seed(): void {
  const projects: Project[] = [
    {
      id: 'a',
      name: 'Aye',
      path: '/work/a',
      tabs: [tab('shell', { resume: RECORD }), tab('dev')],
    },
    {
      id: 'b',
      name: 'Bee',
      path: '/work/b',
      isExpanded: false,
      tabs: [tab('shell')],
    },
  ]
  $projects.set(projects)
  $activeProjectId.set('a')
  $activeTabId.set({ a: 'shell', b: 'shell' })
}

const tabsOf = (id: string) =>
  $projects.get().find((p) => p.id === id)?.tabs ?? []

beforeEach(() => {
  closeTab.mockClear()
  $tabMeta.set({})
  $tabRecency.set([])
  $tabRecencyTimes.set({})
  seed()
})

describe('moving the active tab', () => {
  test('it stays selected, in its new project, which opens to show it', () => {
    const before = $activeTabKey.get()
    const moved = moveTabToProject('a', 'shell', 'b')

    expect(moved?.tabId).toBe(tabsOf('b')[1]?.id)
    expect($activeProjectId.get()).toBe('b')
    expect($activeTabId.get().b).toBe(moved?.tabId)
    expect($activeTabId.get().a).toBe('dev')
    expect($projects.get()[1]?.isExpanded).toBe(true)
    // The same terminal is still the active one.
    expect($activeTabKey.get()).toBe(before)
    expect(before).toBe('a:shell')
  })

  test('its recency follows it to its new place, at the same rank and time', () => {
    bumpTabRecency('a:dev')
    bumpTabRecency('a:shell')
    const at = $tabRecencyTimes.get()['a:shell']

    const moved = moveTabToProject('a', 'shell', 'b')
    const place = `b:${moved?.tabId}`

    expect($tabRecency.get()).toEqual([place, 'a:dev'])
    expect($tabRecencyTimes.get()[place]).toBe(at)
    expect($tabRecencyTimes.get()['a:shell']).toBeUndefined()
  })
})

describe('moving a tab that is not active', () => {
  test('a collapsed destination stays collapsed and the selection is untouched', () => {
    moveTabToProject('a', 'dev', 'b')

    expect($projects.get()[1]?.isExpanded).toBe(false)
    expect(tabsOf('b').map((t) => t.id)).toEqual(['shell', 'dev'])
    expect($activeProjectId.get()).toBe('a')
    expect($activeTabId.get()).toEqual({ a: 'shell', b: 'shell' })
  })

  test('moving the last tab of a project leaves the project empty', () => {
    moveTabToProject('b', 'shell', 'a')
    expect(tabsOf('b')).toEqual([])
    expect($activeTabId.get().b).toBe('')
  })
})

// The shell exported AGENT_TERMINAL_TAB_ID=a:shell before the move, and every
// mod and agent hook keeps reporting under that key.
describe('reports from the running process of a moved tab', () => {
  test('they still describe the moved tab, now in its new project', () => {
    const moved = moveTabToProject('a', 'shell', 'b')
    updateTabMeta('a:shell', { type: 'agent', status: 'running', cwd: '/x' })

    const nodes = toSessionNodes({
      projects: $projects.get(),
      tabMeta: $tabMeta.get(),
      recencyTimes: {},
      activeProjectId: $activeProjectId.get(),
      activeTabIds: $activeTabId.get(),
      now: 0,
    })
    const node = nodes.find((n) => n.tabId === moved?.tabId)
    expect(node?.projectId).toBe('b')
    expect(node?.cwd).toBe('/x')
    expect(node?.isCurrent).toBe(true)
  })

  test('the resume record and cwd they write land on the moved tab', () => {
    const moved = moveTabToProject('a', 'shell', 'b')
    const later = { ...RECORD, recordedAt: 20 }
    updateTabResume('a:shell', later)
    updateTabCwd('a:shell', '/work/a/src')

    const arrived = tabsOf('b').find((t) => t.id === moved?.tabId)
    expect(arrived?.resume).toEqual(later)
    expect(arrived?.lastCwd).toBe('/work/a/src')
    expect(tabsOf('a').every((t) => t.resume === undefined)).toBe(true)
  })

  test('its resume record travels with it and is claimed under its key', () => {
    moveTabToProject('a', 'shell', 'b')
    const dest = $projects.get()[1] as Project
    expect(projectRecords(dest)).toEqual([{ tabId: 'a:shell', record: RECORD }])
  })

  test('closing it stops the terminal it actually has', () => {
    const moved = moveTabToProject('a', 'shell', 'b')
    removeTab('b', moved?.tabId ?? '')
    expect(closeTab).toHaveBeenCalledWith('a:shell')
  })
})

describe('reopening a closed tab', () => {
  test('a new tab never takes a key a moved terminal still runs under', () => {
    // `shell-0f0f` moves out of `a` and keeps running as `a:shell-0f0f`;
    // the next tab opened in `a` (Cmd+Shift+T makes a new one) draws the
    // same random suffix.
    $projects.set([
      { id: 'a', name: 'Aye', path: '', tabs: [tab('shell-0f0f')] },
      { id: 'b', name: 'Bee', path: '', tabs: [] },
    ])
    moveTabToProject('a', 'shell-0f0f', 'b')
    const random = spyOn(Math, 'random').mockReturnValueOnce(0x0f0f / 0x10000)

    const reopened = addTab('a')
    random.mockRestore()

    expect(reopened?.id).not.toBe('shell-0f0f')
    expect(reopened?.id.startsWith('shell-0f0f-')).toBe(true)
    expect(tabsOf('b')[0]?.runtimeKey).toBe('a:shell-0f0f')
  })
})
