import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import {
  createSlugger,
  htmlToText,
  linkCommitHashes,
  renderMarkdown,
  replaceDashes,
  rewriteDocHref,
} from './markdown'

describe('htmlToText', () => {
  test('keeps the text and drops the tags', () => {
    assert.equal(
      htmlToText('<p>Tabs <strong>come back</strong></p>'),
      'Tabs come back',
    )
  })

  test('never lets an escaped or nested tag through', () => {
    const text = htmlToText(
      '<p>&lt;script&gt;alert(1)&lt;/script&gt; and <scr<script>ipt>x</p>',
    )
    assert.ok(!/<\s*script/i.test(text), text)
    assert.ok(!text.includes('<'), text)
  })
})

const BLOB = 'https://github.com/DaniAkash/agent-terminal/blob/main'

describe('rewriteDocHref', () => {
  test('points other docs at their site page, keeping the anchor', () => {
    assert.equal(rewriteDocHref('agent-usage.md'), '/docs/agent-usage')
    assert.equal(
      rewriteDocHref('./terminal-resume.md#choosing-what-comes-back'),
      '/docs/terminal-resume#choosing-what-comes-back',
    )
  })

  test('serves files from the website static folder on the site', () => {
    assert.equal(
      rewriteDocHref('../../../static/screenshots/tabs-dark.webp'),
      '/screenshots/tabs-dark.webp',
    )
    assert.equal(
      rewriteDocHref('/apps/website/static/og-image.png#top'),
      '/og-image.png#top',
    )
  })

  test('treats repository root links to a doc as that doc', () => {
    assert.equal(
      rewriteDocHref('/apps/website/src/content/docs/agents.md#hooks'),
      '/docs/agents#hooks',
    )
  })

  test('sends other repository files to GitHub', () => {
    assert.equal(
      rewriteDocHref('/README.md#supported-agents'),
      `${BLOB}/README.md#supported-agents`,
    )
    assert.equal(rewriteDocHref('/apps/companion'), `${BLOB}/apps/companion`)
    assert.equal(
      rewriteDocHref('../../../../../CONTRIBUTING.md'),
      `${BLOB}/CONTRIBUTING.md`,
    )
    assert.equal(
      rewriteDocHref('assets/a.png'),
      `${BLOB}/apps/website/src/content/docs/assets/a.png`,
    )
  })

  test('leaves anchors, absolute URLs and paths above the repo alone', () => {
    assert.equal(rewriteDocHref('#how-it-decides'), '#how-it-decides')
    assert.equal(rewriteDocHref('https://kilo.ai'), 'https://kilo.ai')
    assert.equal(rewriteDocHref('mailto:a@example.com'), 'mailto:a@example.com')
    assert.equal(
      rewriteDocHref('../../../../../../outside.md'),
      '../../../../../../outside.md',
    )
  })
})

describe('createSlugger', () => {
  test('matches GitHub anchors, numbering repeats', () => {
    const slug = createSlugger()
    assert.equal(
      slug('Programs that say how to restart them'),
      'programs-that-say-how-to-restart-them',
    )
    assert.equal(
      slug('What `resume-rules.json` keeps?'),
      'what-resume-rulesjson-keeps',
    )
    assert.equal(slug('Notes'), 'notes')
    assert.equal(slug('Notes'), 'notes-1')
  })
})

describe('renderMarkdown', () => {
  const doc = `# Terminal resume

How a tab comes back running what it was running. See [usage](agent-usage.md).

## Choosing what comes back

\`\`\`json
{ "rules": [] }
\`\`\`

<kbd>Cmd</kbd>
`

  test('takes the title from the first heading and the description from the first paragraph', () => {
    const result = renderMarkdown(doc, 'doc')
    assert.equal(result.title, 'Terminal resume')
    assert.equal(
      result.description,
      'How a tab comes back running what it was running. See usage.',
    )
    assert.ok(!result.html.includes('<h1'))
  })

  test('anchors headings, rewrites links and highlights code at build time', () => {
    const result = renderMarkdown(doc, 'doc')
    assert.deepEqual(result.headings, [
      {
        depth: 2,
        text: 'Choosing what comes back',
        id: 'choosing-what-comes-back',
      },
    ])
    assert.ok(result.html.includes('<h2 id="choosing-what-comes-back">'))
    assert.ok(result.html.includes('href="/docs/agent-usage"'))
    assert.ok(result.html.includes('class="token'))
    assert.ok(result.html.includes('<kbd>Cmd</kbd>'))
  })

  test('shows a theme-specific image only in its theme, as GitHub does', () => {
    const result = renderMarkdown(
      '![Sidebar](../../../static/screenshots/sidebar-dark.webp#gh-dark-mode-only)\n![Sidebar](../../../static/screenshots/sidebar-light.webp#gh-light-mode-only)',
      'doc',
    )
    assert.ok(
      result.html.includes(
        '<img src="/screenshots/sidebar-dark.webp" alt="Sidebar" class="hidden dark:block"',
      ),
    )
    assert.ok(
      result.html.includes(
        '<img src="/screenshots/sidebar-light.webp" alt="Sidebar" class="dark:hidden"',
      ),
    )
    assert.ok(!result.html.includes('gh-dark-mode-only'))
  })

  test('shows raw HTML in release notes as text', () => {
    const result = renderMarkdown(
      '<script>alert(1)</script>\n\n### Features',
      'release',
    )
    assert.ok(!result.html.includes('<script>'))
    assert.ok(result.html.includes('&lt;script&gt;'))
    assert.ok(result.html.includes('<h3>Features</h3>'))
  })
})

describe('linkCommitHashes', () => {
  test('links git-cliff commit hashes and nothing else', () => {
    assert.equal(
      linkCommitHashes('- Fix the thing (6f13386)\n- Keep (v0.9.0)'),
      '- Fix the thing ([`6f13386`](https://github.com/DaniAkash/agent-terminal/commit/6f13386))\n- Keep (v0.9.0)',
    )
  })
})

describe('replaceDashes', () => {
  test('turns label dashes into colons, clause dashes into commas and ranges into hyphens', () => {
    assert.equal(
      replaceDashes(
        '**Branded glyphs** \u2014 every agent. Not automatic \u2014 grab it. Tabs 1\u20139',
      ),
      '**Branded glyphs**: every agent. Not automatic, grab it. Tabs 1-9',
    )
  })
})
