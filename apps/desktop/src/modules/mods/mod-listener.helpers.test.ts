import { describe, expect, test } from 'bun:test'
import { isStaleAgentClear } from './mod-listener.helpers'

describe('isStaleAgentClear', () => {
  test('a clear for the agent the tab runs applies', () => {
    expect(isStaleAgentClear('claude-code', 'claude-code')).toBe(false)
  })

  test('a clear for another agent is dropped', () => {
    expect(isStaleAgentClear('claude-code', 'codex')).toBe(true)
  })

  test('a clear that names no agent, or a tab with none, applies as before', () => {
    expect(isStaleAgentClear('claude-code', undefined)).toBe(false)
    expect(isStaleAgentClear(undefined, 'codex')).toBe(false)
  })
})
