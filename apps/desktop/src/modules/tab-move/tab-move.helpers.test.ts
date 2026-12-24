import { describe, expect, test } from 'bun:test'
import {
  freeProjectId,
  freeTabId,
  moveTabInTree,
  neighbourAfterLeaving,
} from '@/modules/tab-move/tab-move.helpers'
import type { Project, Tab } from '@/screens/workspace/workspace.types'

const tab = (id: string, extra: Partial<Tab> = {}): Tab => ({
  id,
  label: id,
  cmd: '',
  ...extra,
})

const project = (id: string, tabs: Tab[], extra: Partial<Project> = {}) => ({
  id,
  name: id.toUpperCase(),
  path: `/work/${id}`,
  tabs,
  ...extra,
})

/** A suffix generator that hands out the given values in order. */
const suffixes =
  (...values: string[]) =>
  () =>
    values.shift() ?? 'zzzz'

const tabsOf = (projects: Project[], id: string) =>
  projects.find((p) => p.id === id)?.tabs ?? []

describe('moving a tab between projects', () => {
  test('the tab object travels whole and keeps the key its terminal runs under', () => {
    const resume = { program: 'claude', cwd: '/work/a', recordedAt: 5 }
    const claude = tab('claude-1a2b', {
      label: 'review',
      lastCwd: '/work/a/src',
      userRenamed: true,
      resume,
      resumeAttempt: 5,
      resumeEager: true,
    })
    const moved = moveTabInTree(
      [project('a', [tab('shell'), claude]), project('b', [tab('shell')])],
      { fromProjectId: 'a', tabId: 'claude-1a2b', toProjectId: 'b' },
    )

    expect(moved?.runtimeKey).toBe('a:claude-1a2b')
    expect(moved?.tabId).toBe('claude-1a2b')
    expect(tabsOf(moved?.projects ?? [], 'a').map((t) => t.id)).toEqual([
      'shell',
    ])
    expect(tabsOf(moved?.projects ?? [], 'b')[1]).toEqual({
      ...claude,
      runtimeKey: 'a:claude-1a2b',
    })
  })

  test('an id the destination already has is replaced, and the label is not', () => {
    // Every project starts with a tab called `shell`.
    const moved = moveTabInTree(
      [project('a', [tab('shell')]), project('b', [tab('shell')])],
      { fromProjectId: 'a', tabId: 'shell', toProjectId: 'b' },
      suffixes('1a2b'),
    )

    const [kept, arrived] = tabsOf(moved?.projects ?? [], 'b')
    expect(kept).toEqual(tab('shell'))
    expect(arrived).toEqual({
      ...tab('shell-1a2b'),
      label: 'shell',
      runtimeKey: 'a:shell',
    })
    expect(moved?.tabId).toBe('shell-1a2b')
  })

  test('the runtime key is the one the terminal started with, however often it moves', () => {
    const first = moveTabInTree(
      [project('a', [tab('dev')]), project('b', []), project('c', [])],
      { fromProjectId: 'a', tabId: 'dev', toProjectId: 'b' },
    )
    const second = moveTabInTree(first?.projects ?? [], {
      fromProjectId: 'b',
      tabId: 'dev',
      toProjectId: 'c',
    })

    expect(second?.runtimeKey).toBe('a:dev')
    expect(tabsOf(second?.projects ?? [], 'c')[0]?.runtimeKey).toBe('a:dev')
  })

  test('a tab moved back to where its terminal started is plain again', () => {
    const out = moveTabInTree(
      [project('a', []), project('b', [tab('dev')]), project('c', [])],
      { fromProjectId: 'b', tabId: 'dev', toProjectId: 'a' },
    )
    const there = moveTabInTree(
      [project('a', [tab('dev')]), project('b', [])],
      { fromProjectId: 'a', tabId: 'dev', toProjectId: 'b' },
    )
    const back = moveTabInTree(there?.projects ?? [], {
      fromProjectId: 'b',
      tabId: 'dev',
      toProjectId: 'a',
    })

    expect(tabsOf(out?.projects ?? [], 'a')[0]?.runtimeKey).toBe('b:dev')
    expect(tabsOf(back?.projects ?? [], 'a')[0]).toEqual(tab('dev'))
  })

  test('a place another moved tab still runs under is never handed out', () => {
    // `shell` left `a` and its terminal still runs as `a:shell`. A tab
    // called `shell` arriving in `a` must not take that place.
    const projects = [
      project('a', []),
      project('b', [tab('shell', { runtimeKey: 'a:shell' })]),
      project('c', [tab('shell')]),
    ]
    const moved = moveTabInTree(
      projects,
      { fromProjectId: 'c', tabId: 'shell', toProjectId: 'a' },
      suffixes('9f9f'),
    )

    expect(moved?.tabId).toBe('shell-9f9f')
    expect(moved?.runtimeKey).toBe('c:shell')
  })

  test('the tab lands where it was dropped, clamped to the list', () => {
    const projects = [
      project('a', [tab('x')]),
      project('b', [tab('one'), tab('two')]),
    ]
    const at = (toIndex: number) =>
      tabsOf(
        moveTabInTree(projects, {
          fromProjectId: 'a',
          tabId: 'x',
          toProjectId: 'b',
          toIndex,
        })?.projects ?? [],
        'b',
      ).map((t) => t.id)

    expect(at(0)).toEqual(['x', 'one', 'two'])
    expect(at(1)).toEqual(['one', 'x', 'two'])
    expect(at(99)).toEqual(['one', 'two', 'x'])
  })

  test('a collapsed destination stays collapsed unless the tab must be shown', () => {
    const projects = [
      project('a', [tab('x')]),
      project('b', [], { isExpanded: false }),
    ]
    const move = { fromProjectId: 'a', tabId: 'x', toProjectId: 'b' }

    const quiet = moveTabInTree(projects, move)
    const shown = moveTabInTree(projects, { ...move, reveal: true })

    expect(quiet?.projects[1]?.isExpanded).toBe(false)
    expect(shown?.projects[1]?.isExpanded).toBe(true)
  })

  test('there is nothing to move within one project or for a missing tab', () => {
    const projects = [project('a', [tab('x')]), project('b', [])]
    expect(
      moveTabInTree(projects, {
        fromProjectId: 'a',
        tabId: 'x',
        toProjectId: 'a',
      }),
    ).toBeNull()
    expect(
      moveTabInTree(projects, {
        fromProjectId: 'a',
        tabId: 'nope',
        toProjectId: 'b',
      }),
    ).toBeNull()
  })
})

describe('free ids', () => {
  // Closing a tab and reopening it with Cmd+Shift+T makes a new tab. Its id
  // must not be a place a moved tab's terminal still runs under.
  test('a reopened tab never takes the key of a moved terminal', () => {
    const projects = [
      project('a', []),
      project('b', [tab('shell-1a2b', { runtimeKey: 'a:shell-1a2b' })]),
    ]
    expect(
      freeTabId(projects, 'a', 'shell-1a2b', { suffix: suffixes('77aa') }),
    ).toBe('shell-1a2b-77aa')
    expect(freeTabId(projects, 'a', 'shell-3c4d')).toBe('shell-3c4d')
  })

  test('an id already in the project is replaced', () => {
    const projects = [project('a', [tab('dev')])]
    expect(freeTabId(projects, 'a', 'dev', { suffix: suffixes('0001') })).toBe(
      'dev-0001',
    )
  })

  test('a new project never reuses an id whose shell place is taken', () => {
    const projects = [
      project('b', [tab('shell', { runtimeKey: 'project-1-aaaa:shell' })]),
    ]
    expect(freeProjectId(projects, 'project-1', suffixes('aaaa', 'bbbb'))).toBe(
      'project-1-bbbb',
    )
  })
})

describe('neighbourAfterLeaving', () => {
  const p = project('a', [tab('one'), tab('two'), tab('three')])

  test('the tab before it, else the first, else none', () => {
    expect(neighbourAfterLeaving(p, 'two')).toBe('one')
    expect(neighbourAfterLeaving(p, 'one')).toBe('two')
    expect(neighbourAfterLeaving(project('a', [tab('only')]), 'only')).toBe('')
  })
})
