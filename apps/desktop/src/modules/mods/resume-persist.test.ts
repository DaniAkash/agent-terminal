import { mock } from 'bun:test'

// Mock IPC before any store import so Tauri invoke() is never called.
mock.module('@/modules/ipc/commands', () => ({
  IPC: {
    saveProjects: mock(() => Promise.resolve()),
    closeTab: mock(() => Promise.resolve()),
    openTab: mock(() => Promise.resolve(true)),
    writePty: mock(() => Promise.resolve()),
    resizePty: mock(() => Promise.resolve()),
    listProjects: mock(() => Promise.resolve([])),
    syncProjectsToWss: mock(() => Promise.resolve()),
    reportMobileOpError: mock(() => Promise.resolve()),
    reportMobileOpOk: mock(() => Promise.resolve()),
  },
}))

import { beforeEach, describe, expect, test } from 'bun:test'
import { resumeRecordFor } from '@/modules/mods/resume-persist'
import {
  $projects,
  removeTab,
  updateTabResume,
} from '@/modules/stores/$projects'
import type { TabMeta } from '@/modules/stores/$tabMeta'
import type { Project, ResumeRecord } from '@/screens/workspace/workspace.types'

const NOW = 1_765_000_000_500

function agentMeta(overrides: Partial<TabMeta> = {}): TabMeta {
  return {
    status: 'running',
    type: 'agent',
    agentId: 'claude-code',
    agentCmd: 'claude --model sonnet',
    cwd: '/tmp/agent-terminal',
    ...overrides,
  }
}

describe('resumeRecordFor', () => {
  test('records the observed command line, split into argv', () => {
    expect(resumeRecordFor(agentMeta(), NOW)).toEqual({
      argv: ['claude', '--model', 'sonnet'],
      cwd: '/tmp/agent-terminal',
      agentId: 'claude-code',
      recordedAt: NOW,
    })
  })

  test('records the conversation the agent is in once it is pinned', () => {
    const record = resumeRecordFor(agentMeta({ agentSessionId: '1a2b3c' }), NOW)
    expect(record?.sessionId).toBe('1a2b3c')
  })

  // The pin settles a sweep or two after the agent is first seen, so the
  // first record written for a tab has no session on it.
  test('leaves the conversation out until the pin settles', () => {
    expect(resumeRecordFor(agentMeta(), NOW)).not.toHaveProperty('sessionId')
  })

  // Every other timestamp a tab carries is in milliseconds. A record kept in
  // seconds reads as 1970 the first time it is compared against one.
  test('records the clock it was given, in milliseconds', () => {
    expect(resumeRecordFor(agentMeta(), NOW)?.recordedAt).toBe(NOW)
  })

  test('collapses the runs of whitespace a ps line can carry', () => {
    const record = resumeRecordFor(
      agentMeta({ agentCmd: '  claude   --verbose  ' }),
      NOW,
    )
    expect(record?.argv).toEqual(['claude', '--verbose'])
  })

  test('has nothing to record for a plain shell', () => {
    expect(
      resumeRecordFor({ status: 'idle', type: 'shell', cwd: '/tmp' }, NOW),
    ).toBeNull()
    expect(resumeRecordFor(undefined, NOW)).toBeNull()
  })

  test('refuses a record it could not put back', () => {
    // No directory to start in, and no command to start.
    expect(resumeRecordFor(agentMeta({ cwd: undefined }), NOW)).toBeNull()
    expect(resumeRecordFor(agentMeta({ agentCmd: '   ' }), NOW)).toBeNull()
    expect(resumeRecordFor(agentMeta({ agentId: undefined }), NOW)).toBeNull()
  })
})

const RECORD: ResumeRecord = {
  argv: ['claude'],
  cwd: '/tmp/agent-terminal',
  agentId: 'claude-code',
  recordedAt: NOW,
}

const PROJECT: Project = {
  id: 'p1',
  name: 'agent-terminal',
  path: '/p1',
  pinned: false,
  tabs: [
    { id: 't1', label: 'claude', cmd: '', pinned: false },
    { id: 't2', label: 'shell', cmd: '', pinned: false },
  ],
}

const tabsOf = () => $projects.get()[0]?.tabs ?? []

describe('updateTabResume', () => {
  beforeEach(() => {
    $projects.set([structuredClone(PROJECT)])
  })

  test('writes the record onto its own tab only', () => {
    updateTabResume('p1:t1', RECORD)
    expect(tabsOf()[0]?.resume).toEqual(RECORD)
    expect(tabsOf()[1]?.resume).toBeUndefined()
  })

  test('a write that lands after a deliberate close brings nothing back', () => {
    removeTab('p1', 't1')
    updateTabResume('p1:t1', RECORD)
    expect(tabsOf().map((t) => t.id)).toEqual(['t2'])
    expect(tabsOf()[0]?.resume).toBeUndefined()
  })
})
