import { mock } from 'bun:test'

// Mock IPC before any store import so Tauri invoke() is never called.
// `openTab` answers by tab id, which is how a test drives the refusal branch
// without reaching into the mock to reprogram it.
mock.module('@/modules/ipc/commands', () => ({
  IPC: {
    saveProjects: mock(() => Promise.resolve()),
    openTab: mock((tabId: string) =>
      Promise.resolve(
        tabId.endsWith('refused')
          ? { spawned: true, resumeRefused: 'the shell cannot' }
          : { spawned: true },
      ),
    ),
    syncProjectsToWss: mock(() => Promise.resolve()),
  },
}))

import { describe, expect, test } from 'bun:test'
import { IPC } from '@/modules/ipc/commands'
import { mayResume, openResumedTab } from '@/modules/resume/restore'
import { $projects } from '@/modules/stores/$projects'
import type {
  Project,
  ResumeRecord,
  Tab,
} from '@/screens/workspace/workspace.types'

const RECORDED_AT = 1_765_000_000_500

function record(): ResumeRecord {
  return {
    program: 'claude',
    argv: ['claude'],
    cwd: '/work',
    agentId: 'claude-code',
    recordedAt: RECORDED_AT,
  }
}

function tab(id: string, overrides: Partial<Tab> = {}): Tab {
  return { id, label: id, cmd: '', ...overrides }
}

function seed(tabs: Tab[]): void {
  const project: Project = {
    id: 'p1',
    name: 'work',
    path: '/work',
    tabs,
  }
  $projects.set([structuredClone(project)])
}

describe('openResumedTab', () => {
  const noData = () => {}

  test('a tab that comes back keeps its attempt spent', async () => {
    seed([tab('t1', { resume: record() })])
    const opened = await openResumedTab(
      'p1:t1',
      'p1',
      't1',
      '/work',
      '/work',
      noData,
    )
    expect(opened.resumeRefused).toBeUndefined()
    expect(IPC.openTab).toHaveBeenLastCalledWith(
      'p1:t1',
      '/work',
      '/work',
      [expect.objectContaining({ tabId: 'p1:t1' })],
      noData,
    )
    expect($projects.get()[0].tabs[0].resumeAttempt).toBe(RECORDED_AT)
  })

  // Nothing ran, so nothing can have crashed. The attempt goes back, so the
  // tab tries again on the next launch and says why if it is refused again.
  test('a refusal on open gives the attempt back', async () => {
    seed([tab('refused', { resume: record() })])
    const opened = await openResumedTab(
      'p1:refused',
      'p1',
      'refused',
      '/work',
      '/work',
      noData,
    )
    expect(opened.resumeRefused).toBe('the shell cannot')
    const refused = $projects.get()[0].tabs[0]
    expect(refused.resumeAttempt).toBeUndefined()
    expect(mayResume($projects.get()[0], refused, true)).toBe(true)
  })

  test('a tab with nothing to claim opens as a shell and changes nothing', async () => {
    seed([tab('t2')])
    await openResumedTab('p1:t2', 'p1', 't2', '/work', '/work', noData)
    expect(IPC.openTab).toHaveBeenLastCalledWith(
      'p1:t2',
      '/work',
      '/work',
      null,
      noData,
    )
    expect($projects.get()[0].tabs[0].resumeAttempt).toBeUndefined()
  })
})
