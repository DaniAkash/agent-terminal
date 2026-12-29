import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { groupDocs, orderedDocs } from './docs.nav'

const doc = (slug: string, title = slug) => ({ slug, title, description: '' })

describe('groupDocs', () => {
  test('orders listed docs and keeps unlisted ones under More', () => {
    const groups = groupDocs([
      doc('terminal-resume'),
      doc('zeta-guide', 'Zeta guide'),
      doc('getting-started'),
      doc('alpha-guide', 'Alpha guide'),
    ])
    assert.deepEqual(
      groups.map((group) => [group.title, group.docs.map((item) => item.slug)]),
      [
        ['Get started', ['getting-started']],
        ['Using the app', ['terminal-resume']],
        ['More', ['alpha-guide', 'zeta-guide']],
      ],
    )
    assert.deepEqual(
      orderedDocs(groups).map((item) => item.slug),
      ['getting-started', 'terminal-resume', 'alpha-guide', 'zeta-guide'],
    )
  })
})
