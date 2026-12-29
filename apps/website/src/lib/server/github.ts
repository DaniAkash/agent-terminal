import {
  CF_PAGES_BRANCH,
  GITHUB_TOKEN,
  REQUIRE_RELEASES,
} from '$app/env/private'
import { parseReleases, type Release } from '../releases'

const API = 'https://api.github.com/repos/DaniAkash/agent-terminal'

function headers(): HeadersInit {
  const base: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'agent-terminal.org build',
    'X-GitHub-Api-Version': '2022-11-28',
  }
  if (GITHUB_TOKEN) base.Authorization = `Bearer ${GITHUB_TOKEN}`
  return base
}

/**
 * A production build fails rather than publish an empty changelog: Cloudflare
 * then keeps the last good deployment live. Local and preview builds carry on.
 */
function mustSucceed(): boolean {
  return REQUIRE_RELEASES === '1' || CF_PAGES_BRANCH === 'main'
}

function report(message: string) {
  // biome-ignore lint/suspicious/noConsole: the build log is the only place a fetch failure shows up.
  console.warn(`[github] ${message}`)
}

async function getJson(
  url: string,
): Promise<{ data: unknown; next: string | null }> {
  const response = await fetch(url, {
    headers: headers(),
    signal: AbortSignal.timeout(15_000),
  })
  if (!response.ok) {
    const remaining = response.headers.get('x-ratelimit-remaining') ?? '?'
    throw new Error(
      `GitHub responded ${response.status} for ${url} (ratelimit-remaining=${remaining})`,
    )
  }
  const next =
    response.headers.get('link')?.match(/<([^>]+)>;\s*rel="next"/)?.[1] ?? null
  return { data: await response.json(), next }
}

async function fetchAllReleases(): Promise<unknown[]> {
  const all: unknown[] = []
  let url: string | null = `${API}/releases?per_page=100`
  while (url) {
    const page: { data: unknown; next: string | null } = await getJson(url)
    if (!Array.isArray(page.data))
      throw new Error('GitHub returned a non-list for releases')
    all.push(...page.data)
    url = page.next
  }
  return all
}

let releases: Promise<Release[]> | undefined

/** Every published release, fetched once per build and shared by every page. */
export function getReleases(): Promise<Release[]> {
  releases ??= fetchAllReleases()
    .then(parseReleases)
    .catch((error: unknown) => {
      if (mustSucceed()) throw error
      report(`releases unavailable, building without them: ${String(error)}`)
      return []
    })
  return releases
}

let stars: Promise<number | null> | undefined

export function getStars(): Promise<number | null> {
  stars ??= getJson(API)
    .then(({ data }) => {
      const count = (data as { stargazers_count?: unknown }).stargazers_count
      return typeof count === 'number' ? count : null
    })
    .catch((error: unknown) => {
      report(`star count unavailable: ${String(error)}`)
      return null
    })
  return stars
}
