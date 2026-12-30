import { describe, expect, test } from 'bun:test'
import type { TabMeta } from '@/modules/stores/$tabMeta'
import type { Project } from '@/screens/workspace/workspace.types'
import { buildSyncPayload } from './projects-sync.helpers'

function meta(partial: Partial<TabMeta>): TabMeta {
  return { status: 'idle', type: 'shell', ...partial }
}

const projects: Project[] = [
  {
    id: 'p1',
    name: 'acme-web',
    path: '/tmp/acme-web',
    tabs: [{ id: 't1', label: 'dev', cmd: '' }],
  },
]

describe('the program a tab sends', () => {
  const sync = (m: TabMeta) =>
    buildSyncPayload(projects, { 'p1:t1': m }, {}, {})[0]?.tabs[0]?.program

  test('a tab running a dev server sends its first program with an icon', () => {
    expect(sync(meta({ status: 'running', programs: ['npm', 'vite'] }))).toBe(
      'npm',
    )
  })

  test('a tab running an agent sends the agent and no program', () => {
    const m = meta({
      type: 'agent',
      agentId: 'claude-code',
      agentCmd: 'claude',
      programs: ['bun'],
    })
    const tab = buildSyncPayload(projects, { 'p1:t1': m }, {}, {})[0]?.tabs[0]
    expect(tab?.agentId).toBe('claude-code')
    expect(tab?.program).toBeUndefined()
  })

  test('a program with no icon, or a shell at its prompt, sends nothing', () => {
    expect(
      sync(meta({ status: 'running', programs: ['my-script'] })),
    ).toBeUndefined()
    expect(sync(meta({}))).toBeUndefined()
  })
})
