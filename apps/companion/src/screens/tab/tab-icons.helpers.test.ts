import { describe, expect, test } from 'bun:test'
import type { TabSummary } from '@/modules/wss/protocol.gen'
import { tabIconsFor } from './tab-status.helpers'

const NOW = 1_000_000

function summary(partial: Partial<TabSummary>): TabSummary {
  return {
    tab_id: 'p1:t1',
    label: 'dev',
    pinned: false,
    user_renamed: false,
    is_spawned: true,
    ...partial,
  }
}

describe('tabIconsFor', () => {
  test('a program the desktop names takes the place of the dot', () => {
    const { visual, program } = tabIconsFor(
      summary({ agent_state: 'running', program: 'npm' }),
      NOW,
    )
    expect(visual.kind).toBe('shell')
    expect(program).toMatchObject({ kind: 'logo', id: 'npm' })
  })

  test('an agent keeps its mark whatever program is named', () => {
    const { visual, program } = tabIconsFor(
      summary({
        agent_id: 'claude-code',
        agent_state: 'running',
        program: 'npm',
      }),
      NOW,
    )
    expect(visual.kind).toBe('agent')
    expect(program).toBeNull()
  })

  test('a key this build has no icon for, or no key, keeps the dot', () => {
    expect(
      tabIconsFor(
        summary({ agent_state: 'running', program: 'from-a-newer-desktop' }),
        NOW,
      ).program,
    ).toBeNull()
    expect(
      tabIconsFor(summary({ agent_state: 'idle' }), NOW).program,
    ).toBeNull()
  })
})
