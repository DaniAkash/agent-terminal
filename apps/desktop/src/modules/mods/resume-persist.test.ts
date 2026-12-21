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
import type { ProcessInfo, TabMeta } from '@/modules/stores/$tabMeta'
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

function proc(name: string): ProcessInfo {
  return {
    pid: 404,
    name,
    command: `${name} run dev`,
    memoryKb: 1024,
    elapsedTime: '00:30',
    listeningPorts: [],
  }
}

/** A tab running something the registry has never heard of. */
function programMeta(overrides: Partial<TabMeta> = {}): TabMeta {
  return {
    status: 'running',
    type: 'shell',
    cwd: '/tmp/agent-terminal',
    processes: [proc('npm')],
    ...overrides,
  }
}

describe('resumeRecordFor', () => {
  test('records the observed command line, split into argv', () => {
    expect(resumeRecordFor(agentMeta(), NOW)).toEqual({
      program: 'claude',
      argv: ['claude', '--model', 'sonnet'],
      cwd: '/tmp/agent-terminal',
      agentId: 'claude-code',
      recordedAt: NOW,
    })
  })

  // The record is what a tab comes back saying it ran, which is worth having
  // for a program that cannot come back at all: without it the tab returns a
  // shell that explains nothing.
  test('records a program the registry has never heard of, by name', () => {
    expect(resumeRecordFor(programMeta(), NOW)).toEqual({
      program: 'npm',
      cwd: '/tmp/agent-terminal',
      recordedAt: NOW,
    })
  })

  // `projects.json` is plaintext on disk and an arbitrary command line can
  // carry a bearer token or a database URL. A program that could not be
  // started again anyway is recorded by name alone.
  test('keeps no command line for a program with no recipe', () => {
    const record = resumeRecordFor(programMeta(), NOW)
    expect(record).not.toHaveProperty('argv')
    expect(record).not.toHaveProperty('agentId')
  })

  test('strips the path off a program invoked by one', () => {
    const record = resumeRecordFor(
      agentMeta({ agentCmd: '/opt/homebrew/bin/claude --verbose' }),
      NOW,
    )
    expect(record?.program).toBe('claude')
  })

  // The scan answers ambiguity with nothing rather than a guess, and so does
  // this: naming the tab after whichever program was listed first is a coin
  // toss, and the name is the whole of the record.
  test('records the command line of a program the scan marked trusted', () => {
    const trusted = {
      ...proc('npm'),
      command: 'npm run dev --port 3000',
      trusted: true,
      keptEnv: { NODE_ENV: 'development' },
    }
    const record = resumeRecordFor(programMeta({ processes: [trusted] }), NOW)
    expect(record).toEqual({
      program: 'npm',
      argv: ['npm', 'run', 'dev', '--port', '3000'],
      env: { NODE_ENV: 'development' },
      cwd: '/tmp/agent-terminal',
      recordedAt: NOW,
    })
  })

  // Trust is decided on the Rust side. Without its mark, a command line and
  // anything that came with it stay off the record.
  test('records only the name of a program the scan did not mark trusted', () => {
    const untrusted = {
      ...proc('psql'),
      command: 'psql postgres://user:secret@host/db',
      keptEnv: { PGPASSWORD: 'secret' },
    }
    const record = resumeRecordFor(programMeta({ processes: [untrusted] }), NOW)
    expect(record).toEqual({
      program: 'psql',
      cwd: '/tmp/agent-terminal',
      recordedAt: NOW,
    })
  })

  test('records nothing while two programs are running at once', () => {
    expect(
      resumeRecordFor(
        programMeta({ processes: [proc('npm'), proc('vite')] }),
        NOW,
      ),
    ).toBeNull()
  })

  test('records the conversation the agent is in once it is pinned', () => {
    const record = resumeRecordFor(agentMeta({ agentSessionId: '1a2b3c' }), NOW)
    expect(record?.sessionId).toBe('1a2b3c')
  })

  test('records the values the agent kept', () => {
    const record = resumeRecordFor(
      agentMeta({ agentEnv: { CLAUDE_CONFIG_DIR: '/profiles/work' } }),
      NOW,
    )
    expect(record?.env).toEqual({ CLAUDE_CONFIG_DIR: '/profiles/work' })
  })

  test('records no environment when the agent kept nothing', () => {
    expect(
      resumeRecordFor(agentMeta({ agentEnv: {} }), NOW),
    ).not.toHaveProperty('env')
    expect(resumeRecordFor(agentMeta(), NOW)).not.toHaveProperty('env')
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

  test('has nothing to record for a tab sitting at a prompt', () => {
    expect(
      resumeRecordFor({ status: 'idle', type: 'shell', cwd: '/tmp' }, NOW),
    ).toBeNull()
    expect(resumeRecordFor(undefined, NOW)).toBeNull()
  })

  test('refuses a record with nowhere to come back to', () => {
    expect(resumeRecordFor(agentMeta({ cwd: undefined }), NOW)).toBeNull()
    expect(resumeRecordFor(programMeta({ cwd: undefined }), NOW)).toBeNull()
  })

  // An agent whose command line did not survive the scan is recorded as the
  // program the scan did see, which is the same record any other program
  // leaves: a name, with no command line to rebuild from.
  test('falls back to the program name when the command line is gone', () => {
    const record = resumeRecordFor(
      agentMeta({ agentCmd: '   ', processes: [proc('claude')] }),
      NOW,
    )
    expect(record).toEqual({
      program: 'claude',
      cwd: '/tmp/agent-terminal',
      recordedAt: NOW,
    })
  })
})

const RECORD: ResumeRecord = {
  program: 'claude',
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

  test('a cleared record is removed from its tab', () => {
    updateTabResume('p1:t1', RECORD)
    updateTabResume('p1:t1', null)
    expect(tabsOf()[0]).not.toHaveProperty('resume', RECORD)
    expect(tabsOf()[0]?.resume).toBeUndefined()
  })

  test('a write that lands after a deliberate close brings nothing back', () => {
    removeTab('p1', 't1')
    updateTabResume('p1:t1', RECORD)
    expect(tabsOf().map((t) => t.id)).toEqual(['t2'])
    expect(tabsOf()[0]?.resume).toBeUndefined()
  })
})
