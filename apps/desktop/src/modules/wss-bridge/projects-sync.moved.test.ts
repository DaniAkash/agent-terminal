import { describe, expect, test } from 'bun:test'
import type { TabMeta } from '@/modules/stores/$tabMeta'
import { buildSyncPayload } from '@/modules/wss-bridge/projects-sync.helpers'
import type { Project } from '@/screens/workspace/workspace.types'

const meta = (patch: Partial<TabMeta>): TabMeta => ({
  status: 'idle',
  type: 'shell',
  ...patch,
})

describe('buildSyncPayload for a moved tab', () => {
  // A tab moved from p0 keeps its terminal's key: runtime state is under that
  // key, recency under the place it has now, and Rust needs the key to find
  // the terminal behind the new place.
  test('a moved tab reads state by its runtime key and recency by its place', () => {
    const moved: Project[] = [
      {
        id: 'p1',
        name: 'browseros',
        path: '',
        tabs: [
          { id: 'shell-1a2b', label: 'shell', cmd: '', runtimeKey: 'p0:shell' },
        ],
      },
    ]
    const [project] = buildSyncPayload(
      moved,
      { 'p0:shell': meta({ status: 'running' }) },
      { 'p1:shell-1a2b': 42, 'p0:shell': 1 },
      { 'p0:shell': { state: 'running', at: 1700 } },
    )
    expect(project?.tabs[0]).toMatchObject({
      id: 'shell-1a2b',
      runtimeKey: 'p0:shell',
      agentState: 'running',
      agentStateAt: 1700,
      lastActiveAt: 42,
    })
  })
})
