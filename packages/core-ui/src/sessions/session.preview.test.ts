import { describe, expect, test } from 'bun:test'
import { deriveTabVisual } from '../agent/agent.helpers'
import type {
  AgentChildReport,
  AgentVisual,
  TabVisual,
  WireTabState,
} from '../agent/agent.types'
import {
  childLabel,
  childStatus,
  childVisual,
  previewChildren,
  previewStatus,
} from './session.preview'

const NOW = 1_700_000_000_000

function agentVisual(state: WireTabState): AgentVisual {
  const visual: TabVisual = deriveTabVisual(
    { agentId: 'claude-code', state },
    NOW,
  )
  if (visual.kind !== 'agent') throw new Error('expected an agent visual')
  return visual
}

function child(
  id: string,
  extra: Partial<AgentChildReport> = {},
): AgentChildReport {
  return { id, state: 'in-progress', updatedAt: NOW, ...extra }
}

describe('previewStatus', () => {
  test('is the state word alone when the agent said nothing', () => {
    expect(previewStatus(agentVisual('running'), undefined)).toBe('running')
  })

  test("carries the agent's own line and its progress", () => {
    const status = previewStatus(agentVisual('running'), {
      msg: 'Counting files in directory',
      progress: 40,
    })
    expect(status).toBe('running · Counting files in directory · 40%')
  })

  test('a named reason replaces the generic "needs you"', () => {
    const waiting = agentVisual('awaiting')
    expect(previewStatus(waiting, undefined)).toBe('needs you')
    expect(previewStatus(waiting, { kind: 'permission' })).toBe(
      'needs approval',
    )
    expect(previewStatus(waiting, { kind: 'question' })).toBe('needs an answer')
    expect(previewStatus(waiting, { kind: 'auth' })).toBe('needs sign-in')
  })

  test('a reason is only a reason while the agent is waiting', () => {
    // The record keeps its kind through a state change, and "needs
    // approval · done" would describe a turn that is over.
    expect(previewStatus(agentVisual('done'), { kind: 'permission' })).toBe(
      'done',
    )
  })

  test('a blank line is not a line', () => {
    expect(previewStatus(agentVisual('running'), { msg: '   ' })).toBe(
      'running',
    )
  })
})

describe('previewChildren', () => {
  test('a shell has none, whatever it was handed', () => {
    const shell = deriveTabVisual({ state: 'running' }, NOW)
    expect(previewChildren(shell, { children: [child('a')] }).rows).toEqual([])
  })

  test('only a turn in flight or waiting shows its subagents', () => {
    const report = { children: [child('a')] }
    expect(previewChildren(agentVisual('running'), report).rows).toHaveLength(1)
    expect(previewChildren(agentVisual('awaiting'), report).rows).toHaveLength(
      1,
    )
    // A finished turn's leftovers describe work that is already over.
    expect(previewChildren(agentVisual('done'), report).rows).toEqual([])
    expect(previewChildren(agentVisual('idle'), report).rows).toEqual([])
  })

  test('a nested record with no reported parent is still drawn', () => {
    // Codex reports `startup/hooks` without ever reporting `startup`.
    // Rolling it into an ancestor that does not exist would hide it.
    const { rows, overflow } = previewChildren(agentVisual('awaiting'), {
      children: [child('startup/hooks', { state: 'awaiting' })],
    })
    expect(rows.map((row) => row.id)).toEqual(['startup/hooks'])
    expect(overflow).toBe(0)
  })

  test('a descendant rolls up into the ancestor that is drawn', () => {
    const { rows, overflow } = previewChildren(agentVisual('running'), {
      children: [child('build'), child('build/compile'), child('build/link')],
    })
    expect(rows.map((row) => row.id)).toEqual(['build'])
    expect(overflow).toBe(0)
  })

  test('past the cap the rest become a count', () => {
    const children = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((id) => child(id))
    const { rows, overflow } = previewChildren(agentVisual('running'), {
      children,
    })
    expect(rows).toHaveLength(5)
    expect(overflow).toBe(2)
  })
})

describe('childLabel', () => {
  test("prefers the agent's own title", () => {
    expect(childLabel(child('a317', { title: 'Count files' }))).toBe(
      'Count files',
    )
  })

  test('falls back to the id rather than to nothing', () => {
    expect(childLabel(child('a317'))).toBe('a317')
    expect(childLabel(child('a317', { title: '  ' }))).toBe('a317')
  })
})

describe('childStatus', () => {
  test('reads in the same words as the session above it', () => {
    expect(childStatus(child('a', { state: 'awaiting' }), '')).toBe('needs you')
    expect(childStatus(child('a', { state: 'error' }), '')).toBe('failed')
  })

  test('appends whatever the child reported, then its age', () => {
    expect(
      childStatus(child('a', { msg: 'Reading', progress: 10 }), '12s'),
    ).toBe('running · Reading · 10% · 12s')
  })
})

describe('childVisual', () => {
  test('wears the parent mark with its own badge', () => {
    const parent = agentVisual('running')
    const visual = childVisual(parent, child('a', { state: 'awaiting' }))
    expect(visual.agentId).toBe('claude-code')
    expect(visual.art).toBe(parent.art)
    expect(visual.state).toBe('awaiting')
    expect(visual.label).toBe('needs you')
  })

  test('never claims the parent permissions badge', () => {
    // The flag belongs to the session, and a child row sitting under it
    // repeating the warning says the subagent was launched with one.
    const parent = agentVisual('running')
    const visual = childVisual({ ...parent, showDanger: true }, child('a'))
    expect(visual.showDanger).toBe(false)
  })
})
