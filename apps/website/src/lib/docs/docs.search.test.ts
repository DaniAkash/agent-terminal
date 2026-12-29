import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { searchDocs } from './docs.search'

const index = [
  {
    slug: 'terminal-resume',
    title: 'Terminal resume',
    headings: [
      { text: 'Choosing what comes back', id: 'choosing-what-comes-back' },
    ],
    text: 'A tab that was running an agent comes back running that agent. resume-rules.json decides.',
  },
  {
    slug: 'companion',
    title: 'Companion app',
    headings: [{ text: 'Pair over Tailscale', id: 'pair-over-tailscale' }],
    text: 'Approve the six digit code. The phone can come back after a restart.',
  },
]

describe('searchDocs', () => {
  test('ranks title matches first and deep-links a matching heading', () => {
    const results = searchDocs(index, 'tailscale')
    assert.deepEqual(
      results.map((r) => r.href),
      ['/docs/companion#pair-over-tailscale'],
    )
    assert.equal(results[0].heading, 'Pair over Tailscale')
  })

  test('needs every term somewhere in the doc', () => {
    assert.deepEqual(
      searchDocs(index, 'comes back rules').map((r) => r.title),
      ['Terminal resume'],
    )
    assert.deepEqual(
      searchDocs(index, 'back').map((r) => r.title),
      ['Terminal resume', 'Companion app'],
    )
    assert.deepEqual(searchDocs(index, '   '), [])
  })
})
