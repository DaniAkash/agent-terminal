import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import {
  downloadOptions,
  latestStable,
  parseReleases,
  productOf,
} from './releases'

const download = (tag: string, name: string) => ({
  name,
  size: 2_097_152,
  browser_download_url: `https://github.com/DaniAkash/agent-terminal/releases/download/${tag}/${name}`,
})

const api = [
  {
    id: 1,
    tag_name: 'v0.8.0',
    published_at: '2026-11-17T09:45:58Z',
    assets: [],
  },
  {
    id: 2,
    tag_name: 'v0.9.0',
    name: '',
    published_at: '2026-12-29T05:48:15Z',
    assets: [
      download('v0.9.0', 'agent-terminal-aarch64.dmg'),
      {
        name: 'evil.dmg',
        browser_download_url: 'https://example.com/evil.dmg',
      },
    ],
  },
  { id: 3, tag_name: 'companion-v1.6.0', published_at: '2026-12-29T05:48:13Z' },
  {
    id: 4,
    tag_name: 'v1.0.0-rc.1',
    prerelease: true,
    published_at: '2026-12-30T00:00:00Z',
  },
  { id: 5, tag_name: 'v2.0.0', draft: true, published_at: null },
  { id: 6, tag_name: 'nightly', published_at: '2026-12-31T00:00:00Z' },
]

describe('parseReleases', () => {
  test('keeps published desktop and companion releases, newest first', () => {
    const releases = parseReleases(api)
    assert.deepEqual(
      releases.map((release) => [
        release.tag,
        release.product,
        release.version,
      ]),
      [
        ['v1.0.0-rc.1', 'desktop', '1.0.0-rc.1'],
        ['v0.9.0', 'desktop', '0.9.0'],
        ['companion-v1.6.0', 'companion', '1.6.0'],
        ['v0.8.0', 'desktop', '0.8.0'],
      ],
    )
  })

  test('drops assets hosted anywhere but this repository', () => {
    const release = parseReleases(api).find((item) => item.tag === 'v0.9.0')
    assert.deepEqual(
      release?.assets.map((asset) => asset.name),
      ['agent-terminal-aarch64.dmg'],
    )
    assert.equal(release?.name, 'v0.9.0')
  })

  test('is empty for anything but a list', () => {
    assert.deepEqual(parseReleases({ message: 'rate limited' }), [])
  })
})

describe('productOf', () => {
  test('tells desktop and companion tags apart', () => {
    assert.equal(productOf('v0.9.0'), 'desktop')
    assert.equal(productOf('companion-v1.6.0'), 'companion')
    assert.equal(productOf('latest'), null)
  })
})

describe('downloads', () => {
  test('use the latest stable desktop release and fall back to latest/download', () => {
    const latest = latestStable(parseReleases(api), 'desktop')
    assert.equal(latest?.tag, 'v0.9.0')
    const [silicon, intel] = downloadOptions(latest)
    assert.equal(
      silicon.url,
      download('v0.9.0', 'agent-terminal-aarch64.dmg').browser_download_url,
    )
    assert.equal(silicon.size, 2_097_152)
    assert.equal(
      intel.url,
      'https://github.com/DaniAkash/agent-terminal/releases/latest/download/agent-terminal-x64.dmg',
    )
    assert.equal(intel.size, null)
  })

  test('still list every build with no release data', () => {
    assert.equal(downloadOptions(null).length, 6)
  })
})
