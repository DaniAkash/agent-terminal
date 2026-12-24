import { mock } from 'bun:test'

// Mock IPC before any store import so Tauri invoke() is never called.
// `resumeTab` answers by tab id, which is how a test drives the refusal
// branch without reaching into the mock to reprogram it.
mock.module('@/modules/ipc/commands', () => ({
  IPC: {
    saveProjects: mock(() => Promise.resolve()),
    closeTab: mock(() => Promise.resolve()),
    openTab: mock(() => Promise.resolve({ spawned: true })),
    resumeTab: mock((tabId: string) =>
      Promise.resolve(tabId.endsWith('refused') ? 'the shell cannot' : null),
    ),
    writePty: mock(() => Promise.resolve()),
    resizePty: mock(() => Promise.resolve()),
    listProjects: mock(() => Promise.resolve([])),
    syncProjectsToWss: mock(() => Promise.resolve()),
    reportMobileOpError: mock(() => Promise.resolve()),
    reportMobileOpOk: mock(() => Promise.resolve()),
  },
}))

import { beforeEach, describe, expect, test } from 'bun:test'
import { IPC } from '@/modules/ipc/commands'
import {
  claimResume,
  mayResume,
  projectRecords,
  restoreEagerTabs,
} from '@/modules/resume/restore'
import { $projects } from '@/modules/stores/$projects'
import type {
  Project,
  ResumeRecord,
  Tab,
} from '@/screens/workspace/workspace.types'

const RECORDED_AT = 1_765_000_000_500

function record(overrides: Partial<ResumeRecord> = {}): ResumeRecord {
  return {
    program: 'claude',
    argv: ['claude'],
    cwd: '/work',
    agentId: 'claude-code',
    recordedAt: RECORDED_AT,
    ...overrides,
  }
}

/** A record naming a program nothing knows how to start again. */
function programRecord(overrides: Partial<ResumeRecord> = {}): ResumeRecord {
  return {
    program: 'npm',
    cwd: '/work',
    recordedAt: RECORDED_AT,
    ...overrides,
  }
}

function tab(id: string, overrides: Partial<Tab> = {}): Tab {
  return { id, label: id, cmd: '', ...overrides }
}

function project(tabs: Tab[], overrides: Partial<Project> = {}): Project {
  return {
    id: 'p1',
    name: 'work',
    path: '/work',
    tabs,
    ...overrides,
  }
}

function seed(...projects: Project[]): void {
  $projects.set(projects.map((p) => structuredClone(p)))
}

describe('mayResume', () => {
  test('a tab with a record is asked about', () => {
    const t = tab('t1', { resume: record() })
    expect(mayResume(project([t]), t, true)).toBe(true)
  })

  test('a tab that has only ever been a shell is not', () => {
    const t = tab('t1')
    expect(mayResume(project([t]), t, false)).toBe(false)
    expect(mayResume(project([t]), t, true)).toBe(false)
  })

  // The marker is written before the attempt, so a second open after a
  // restore that took the app down with it finds it already there. Without
  // this, a program that crashes on restore crashes on every launch.
  test('a record that has already been tried is not tried again', () => {
    const t = tab('t1', { resume: record(), resumeAttempt: RECORDED_AT })
    expect(mayResume(project([t]), t, true)).toBe(false)
  })

  test('a record written since the last attempt is tried on its own terms', () => {
    const t = tab('t1', {
      resume: record({ recordedAt: RECORDED_AT + 1 }),
      resumeAttempt: RECORDED_AT,
    })
    expect(mayResume(project([t]), t, true)).toBe(true)
  })

  test('a project that opted out resumes nothing', () => {
    const t = tab('t1', { resume: record() })
    expect(mayResume(project([t], { resumeEnabled: false }), t, true)).toBe(
      false,
    )
    expect(mayResume(project([t], { resumeEnabled: true }), t, true)).toBe(true)
  })

  test('the setting being off resumes nothing anywhere', () => {
    const t = tab('t1', { resume: record() })
    expect(mayResume(project([t]), t, false)).toBe(false)
  })
})

describe('projectRecords', () => {
  // Both tabs travel, including the one being decided: whether two tabs want
  // the same conversation can only be answered with both of them in hand.
  test('every record in the project travels, keyed by compound tab id', () => {
    const records = projectRecords(
      project([
        tab('t1', { resume: record() }),
        tab('t2'),
        tab('t3', { resume: record({ sessionId: 'other' }) }),
      ]),
    )
    expect(records.map((r) => r.tabId)).toEqual(['p1:t1', 'p1:t3'])
    expect(records[1].record.sessionId).toBe('other')
  })

  // A program with no recipe still travels. It is refused on the other side,
  // and the refusal is what the tab shows instead of coming back silently as
  // a shell.
  test('a record of a program with no recipe travels too', () => {
    const records = projectRecords(
      project([tab('t1', { resume: programRecord() })]),
    )
    expect(records.map((r) => r.record.program)).toEqual(['npm'])
  })
})

describe('claimResume', () => {
  beforeEach(() => {
    seed(project([tab('t1', { resume: record() }), tab('t2')]))
  })

  test('hands over the project records and marks the attempt first', async () => {
    const records = await claimResume('p1', 't1')
    expect(records?.map((r) => r.tabId)).toEqual(['p1:t1'])
    // Already on disk by the time the caller is told it may resume: the
    // write it waited for carried the marker.
    expect(IPC.saveProjects).toHaveBeenLastCalledWith([
      expect.objectContaining({
        tabs: [
          expect.objectContaining({ id: 't1', resumeAttempt: RECORDED_AT }),
          expect.objectContaining({ id: 't2' }),
        ],
      }),
    ])
  })

  test('a second open of the same record resumes nothing', async () => {
    expect(await claimResume('p1', 't1')).not.toBeNull()
    expect(await claimResume('p1', 't1')).toBeNull()
  })

  test('a tab with no record resumes nothing', async () => {
    expect(await claimResume('p1', 't2')).toBeNull()
  })

  test('a tab that is gone resumes nothing', async () => {
    expect(await claimResume('p1', 'gone')).toBeNull()
    expect(await claimResume('gone', 't1')).toBeNull()
  })
})

describe('restoreEagerTabs', () => {
  test('starts only the tabs marked to come back at launch', async () => {
    seed(
      project([
        tab('lazy', { resume: record() }),
        tab('eager', { resume: record(), resumeEager: true }),
      ]),
    )
    await restoreEagerTabs()
    const attempts = $projects.get()[0].tabs.map((t) => [t.id, t.resumeAttempt])
    expect(attempts).toEqual([
      ['lazy', undefined],
      ['eager', RECORDED_AT],
    ])
    // Both records travel even though one tab is not the one starting.
    expect(IPC.resumeTab).toHaveBeenLastCalledWith('p1:eager', [
      expect.objectContaining({ tabId: 'p1:lazy' }),
      expect.objectContaining({ tabId: 'p1:eager' }),
    ])
  })

  // A tab moved to another project while an earlier one was still being
  // restored keeps its runtime key, so it still starts at launch.
  test('a tab moved before its turn still starts at its new place', async () => {
    seed(
      project([
        tab('first', { resume: record(), resumeEager: true }),
        tab('second', { resume: record(), resumeEager: true }),
      ]),
      project([], { id: 'p2', name: 'other' }),
    )
    const resumeTab = IPC.resumeTab as ReturnType<typeof mock>
    resumeTab.mockImplementationOnce(() => {
      const [from, to] = $projects.get()
      const second = from.tabs.find((t) => t.id === 'second')
      if (!second) throw new Error('fixture lost its second tab')
      $projects.set([
        { ...from, tabs: from.tabs.filter((t) => t.id !== 'second') },
        { ...to, tabs: [{ ...second, runtimeKey: 'p1:second' }] },
      ])
      return Promise.resolve(null)
    })
    await restoreEagerTabs()
    expect(IPC.resumeTab).toHaveBeenLastCalledWith('p1:second', [
      expect.objectContaining({ tabId: 'p1:second' }),
    ])
    expect($projects.get()[1].tabs[0].resumeAttempt).toBe(RECORDED_AT)
  })

  // The restored program rewrites the record before the tab is opened.
  // Opening it must not spend that new record, or the tab would not come back
  // after the next crash.
  test('opening a tab brought back at launch leaves its new record unspent', async () => {
    seed(project([tab('woken', { resume: record(), resumeEager: true })]))
    await restoreEagerTabs()
    const rewritten = record({ recordedAt: RECORDED_AT + 60_000 })
    $projects.set(
      $projects.get().map((p) => ({
        ...p,
        tabs: p.tabs.map((t) => ({ ...t, resume: rewritten })),
      })),
    )
    expect(await claimResume('p1', 'woken')).toBeNull()
    const woken = $projects.get()[0].tabs[0]
    expect(woken.resumeAttempt).toBe(RECORDED_AT)
    expect(mayResume($projects.get()[0], woken, true)).toBe(true)
  })

  // A refused tab started nothing, so opening it still claims, which is the
  // path that shows why it did not come back.
  test('a refused tab is still claimed when it is opened', async () => {
    seed(project([tab('refused', { resume: record(), resumeEager: true })]))
    await restoreEagerTabs()
    expect(await claimResume('p1', 'refused')).not.toBeNull()
  })

  // Nothing ran, so nothing can have crashed, and the reason is only
  // readable on the path that opens the tab. The attempt goes back.
  test('a refused record keeps its attempt for when the tab is opened', async () => {
    seed(project([tab('refused', { resume: record(), resumeEager: true })]))
    await restoreEagerTabs()
    expect($projects.get()[0].tabs[0].resumeAttempt).toBeUndefined()
  })

  // The refusal a recorded program gets every time, for as long as nothing
  // knows how to start it. Spending the one attempt on it would cost the tab
  // the stated reason it would otherwise show when it is opened.
  test('a program with no recipe keeps its attempt too', async () => {
    seed(
      project([tab('refused', { resume: programRecord(), resumeEager: true })]),
    )
    await restoreEagerTabs()
    expect($projects.get()[0].tabs[0].resumeAttempt).toBeUndefined()
  })
})
