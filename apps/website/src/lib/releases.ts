import { REPO_URL } from './markdown/markdown'

export const RELEASES_URL = `${REPO_URL}/releases`
export const LATEST_DOWNLOAD = `${RELEASES_URL}/latest/download`
export const HOMEBREW_COMMAND =
  'brew install --cask daniakash/tap/agent-terminal'

export type ReleaseProduct = 'desktop' | 'companion'

export type ReleaseAsset = { name: string; url: string; size: number }

export type Release = {
  id: number
  tag: string
  product: ReleaseProduct
  version: string
  name: string
  body: string
  url: string
  publishedAt: string | null
  prerelease: boolean
  assets: ReleaseAsset[]
}

export function productOf(tag: string): ReleaseProduct | null {
  if (/^companion-v\d/.test(tag)) return 'companion'
  if (/^v\d/.test(tag)) return 'desktop'
  return null
}

function versionOf(tag: string): string {
  return tag.replace(/^(companion-)?v/, '')
}

function isRepoDownload(url: string): boolean {
  try {
    const parsed = new URL(url)
    return (
      parsed.protocol === 'https:' &&
      parsed.hostname === 'github.com' &&
      parsed.pathname.startsWith('/DaniAkash/agent-terminal/releases/download/')
    )
  } catch {
    return false
  }
}

function parseAsset(value: unknown): ReleaseAsset | null {
  if (!value || typeof value !== 'object') return null
  const asset = value as Record<string, unknown>
  if (
    typeof asset.name !== 'string' ||
    typeof asset.browser_download_url !== 'string'
  )
    return null
  if (!isRepoDownload(asset.browser_download_url)) return null
  return {
    name: asset.name,
    url: asset.browser_download_url,
    size: typeof asset.size === 'number' ? asset.size : 0,
  }
}

function parseRelease(value: unknown): Release | null {
  if (!value || typeof value !== 'object') return null
  const release = value as Record<string, unknown>
  if (release.draft === true) return null
  if (typeof release.id !== 'number' || typeof release.tag_name !== 'string')
    return null
  const product = productOf(release.tag_name)
  if (!product) return null
  const assets = Array.isArray(release.assets)
    ? release.assets.map(parseAsset).filter((asset) => asset !== null)
    : []
  return {
    id: release.id,
    tag: release.tag_name,
    product,
    version: versionOf(release.tag_name),
    name:
      typeof release.name === 'string' && release.name.trim()
        ? release.name.trim()
        : release.tag_name,
    body: typeof release.body === 'string' ? release.body : '',
    url:
      typeof release.html_url === 'string'
        ? release.html_url
        : `${RELEASES_URL}/tag/${release.tag_name}`,
    publishedAt:
      typeof release.published_at === 'string' ? release.published_at : null,
    prerelease: release.prerelease === true,
    assets,
  }
}

/** Published desktop and companion releases from the GitHub API, newest first. */
export function parseReleases(value: unknown): Release[] {
  if (!Array.isArray(value)) return []
  return value
    .map(parseRelease)
    .filter((release) => release !== null)
    .sort((a, b) => (b.publishedAt ?? '').localeCompare(a.publishedAt ?? ''))
}

export function latestStable(
  releases: Release[],
  product: ReleaseProduct,
): Release | null {
  return (
    releases.find(
      (release) => release.product === product && !release.prerelease,
    ) ?? null
  )
}

export type DownloadOption = {
  os: 'macOS' | 'Linux'
  label: string
  detail: string
  file: string
  url: string
  size: number | null
}

const DESKTOP_DOWNLOADS: Omit<DownloadOption, 'url' | 'size'>[] = [
  {
    os: 'macOS',
    label: 'Apple Silicon',
    detail: 'M1 and newer, DMG',
    file: 'agent-terminal-aarch64.dmg',
  },
  {
    os: 'macOS',
    label: 'Intel',
    detail: 'x86-64, DMG',
    file: 'agent-terminal-x64.dmg',
  },
  {
    os: 'Linux',
    label: 'AppImage',
    detail: 'x86-64, portable',
    file: 'agent-terminal-amd64.AppImage',
  },
  {
    os: 'Linux',
    label: 'Debian and Ubuntu',
    detail: 'x86-64, .deb',
    file: 'agent-terminal-amd64.deb',
  },
  {
    os: 'Linux',
    label: 'Fedora and RHEL',
    detail: 'x86-64, .rpm',
    file: 'agent-terminal-x86_64.rpm',
  },
  {
    os: 'Linux',
    label: 'Snap',
    detail: 'x86-64, .snap, installed from the file',
    file: 'agent-terminal-amd64.snap',
  },
]

/** The snap is not in the Snap Store, so it installs from the downloaded file. */
export const SNAP_INSTALL_COMMAND =
  'sudo snap install --dangerous --classic ./agent-terminal-amd64.snap'

/**
 * One row per supported build. A release missing an asset, or no release
 * data at all, falls back to GitHub's stable `latest/download` address, which
 * the release workflow keeps populated under these exact names.
 */
export function downloadOptions(release: Release | null): DownloadOption[] {
  return DESKTOP_DOWNLOADS.map((option) => {
    const asset = release?.assets.find((item) => item.name === option.file)
    return {
      ...option,
      url: asset?.url ?? `${LATEST_DOWNLOAD}/${option.file}`,
      size: asset?.size || null,
    }
  })
}

export function formatSize(bytes: number): string {
  return `${(bytes / 1_048_576).toFixed(1)} MB`
}

export function formatDate(value: string | null): string {
  if (!value) return 'Date unavailable'
  return new Intl.DateTimeFormat('en', {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(value))
}
