import { describe, expect, test } from 'bun:test'
import { resumeRecordFor } from '@/modules/mods/resume-persist'
import type { ProcessInfo, TabMeta } from '@/modules/stores/$tabMeta'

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

function programMeta(overrides: Partial<TabMeta> = {}): TabMeta {
  return {
    status: 'running',
    type: 'shell',
    cwd: '/tmp/agent-terminal',
    processes: [proc('npm')],
    ...overrides,
  }
}

describe('resumeRecordFor, for a program that reported itself', () => {
  const codex = {
    pid: 707,
    program: 'codex',
    argv: ['/opt/bin/codex', 'resume', '019b0000-0000-7000-8000-000000000000'],
    cwd: '/work/repo',
    agentId: 'codex',
    sessionId: '019b0000-0000-7000-8000-000000000000',
    trusted: true,
  }

  // The program said exactly how it comes back, which beats anything the
  // scan can rebuild from its command line.
  test('records the reported command ahead of the agent the scan sees', () => {
    const meta = agentMeta({
      agentId: 'codex',
      agentCmd: 'codex',
      agentPid: 707,
      reported: codex,
    })
    expect(resumeRecordFor(meta, NOW)).toEqual({
      program: 'codex',
      argv: codex.argv,
      cwd: '/work/repo',
      agentId: 'codex',
      sessionId: '019b0000-0000-7000-8000-000000000000',
      source: 'reported',
      recordedAt: NOW,
    })
  })

  // Rust leaves the command line off a report nothing trusts.
  test('records only the name of a reported program nothing trusts', () => {
    const meta = programMeta({
      reported: { pid: 9, program: 'psql', trusted: false },
    })
    expect(resumeRecordFor(meta, NOW)).toEqual({
      program: 'psql',
      cwd: '/tmp/agent-terminal',
      source: 'reported',
      recordedAt: NOW,
    })
  })

  // A quit ends every program at once. Giving way to the scan in that
  // moment would swap an exact session for `resume --last`.
  test('holds a reported program that exited until the scan stops seeing it', () => {
    const exited = agentMeta({
      agentId: 'codex',
      agentCmd: 'codex',
      agentPid: 707,
      reported: codex,
      reportedGone: true,
    })
    expect(resumeRecordFor(exited, NOW)?.source).toBe('reported')
    const caughtUp = { ...exited, agentPid: 808, agentCmd: 'codex --model x' }
    expect(resumeRecordFor(caughtUp, NOW)).toEqual({
      program: 'codex',
      argv: ['codex', '--model', 'x'],
      cwd: '/tmp/agent-terminal',
      agentId: 'codex',
      recordedAt: NOW,
    })
  })

  // A program that asked to be forgotten must not be written back from what
  // the scan still sees of it before it exits.
  test('records nothing of a program that asked to be forgotten', () => {
    const cleared = { pid: 707, at: NOW }
    expect(
      resumeRecordFor(
        agentMeta({ agentPid: 707, resumeCleared: cleared }),
        NOW,
      ),
    ).toBeNull()
    const npm = { ...proc('npm'), pid: 707 }
    expect(
      resumeRecordFor(
        programMeta({ processes: [npm], resumeCleared: cleared }),
        NOW,
      ),
    ).toBeNull()
    expect(
      resumeRecordFor(agentMeta({ agentPid: 808, resumeCleared: cleared }), NOW)
        ?.program,
    ).toBe('claude')
  })
})

describe('resumeRecordFor, for Claude Code reported by a hook', () => {
  const REPORTED = '6444a465-890d-40d5-8259-5246ac9a2d31'
  const PINNED = '7a1c0000-0000-4000-8000-00000000000b'
  const hook = {
    pid: 808,
    program: 'claude',
    argv: ['claude', '--resume', REPORTED],
    cwd: '/work/repo',
    agentId: 'claude-code',
    sessionId: REPORTED,
    trusted: true,
  }

  test('records the session the report names while nothing is pinned', () => {
    const meta = agentMeta({ agentPid: 808, reported: hook })
    expect(resumeRecordFor(meta, NOW)?.sessionId).toBe(REPORTED)
  })

  test('records the pin for the same process over the reported session', () => {
    const meta = agentMeta({
      agentPid: 808,
      agentSessionId: PINNED,
      reported: hook,
    })
    expect(resumeRecordFor(meta, NOW)).toMatchObject({
      argv: hook.argv,
      sessionId: PINNED,
      source: 'reported',
    })
  })

  test('never takes a pin that belongs to another process', () => {
    const meta = agentMeta({
      agentPid: 909,
      agentSessionId: PINNED,
      reported: hook,
    })
    expect(resumeRecordFor(meta, NOW)?.sessionId).toBe(REPORTED)
  })
})
