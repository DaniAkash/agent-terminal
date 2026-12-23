export const GITHUB_CACHE_CONTROL = 'public, max-age=300, s-maxage=300'

const FRESH_MS = 300_000
// Entries outlive their freshness so a failed refresh can serve the last good copy.
const STORED_CACHE_CONTROL = 'public, max-age=604800'
const FETCHED_AT = 'x-github-fetched-at'

const GITHUB_HEADERS = {
  Accept: 'application/vnd.github+json',
  // Cloudflare's fetch sends no User-Agent, and GitHub rejects requests without one.
  'User-Agent': 'agent-terminal.org',
}

// Pages Function responses skip Cloudflare's CDN cache, so the GitHub response
// is kept in the Workers Cache API instead. It is absent outside Cloudflare.
function edgeCache(): Cache | undefined {
  if (typeof caches === 'undefined') return undefined
  return (caches as CacheStorage & { default?: Cache }).default
}

function log(level: 'info' | 'warn', message: string) {
  // biome-ignore lint/suspicious/noConsole: Pages Functions logs are the only view into server-side GitHub failures.
  console[level](`[github] ${message}`)
}

function pathOf(url: string): string {
  const { pathname, search } = new URL(url)
  return pathname + search
}

function rateLimit(response: Response): string {
  const remaining = response.headers.get('x-ratelimit-remaining') ?? '?'
  const reset = response.headers.get('x-ratelimit-reset') ?? '?'
  return `ratelimit-remaining=${remaining} ratelimit-reset=${reset}`
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? `${error.name}: ${error.message}` : 'unknown'
}

function isFresh(response: Response): boolean {
  const fetchedAt = Number(response.headers.get(FETCHED_AT))
  return Date.now() - fetchedAt < FRESH_MS
}

async function store(
  cache: Cache,
  url: string,
  response: Response,
): Promise<Response> {
  const headers = new Headers({
    'cache-control': STORED_CACHE_CONTROL,
    'content-type': response.headers.get('content-type') ?? 'application/json',
    [FETCHED_AT]: String(Date.now()),
  })
  const link = response.headers.get('Link')
  if (link) headers.set('Link', link)
  const fresh = new Response(await response.text(), { headers })
  await cache.put(url, fresh.clone()).catch((error) => {
    log('warn', `cache put failed for ${pathOf(url)}: ${errorMessage(error)}`)
  })
  log('info', `refreshed ${pathOf(url)} ${rateLimit(response)}`)
  return fresh
}

export async function fetchGitHub(
  fetch: typeof globalThis.fetch,
  url: string,
): Promise<Response> {
  const cache = edgeCache()
  const cached = await cache?.match(url).catch((error) => {
    log('warn', `cache match failed for ${pathOf(url)}: ${errorMessage(error)}`)
    return undefined
  })
  if (cached && isFresh(cached)) return cached

  const fallback = cached ? 'serving the last good copy' : 'no cached copy'
  let response: Response
  try {
    response = await fetch(url, {
      headers: GITHUB_HEADERS,
      signal: AbortSignal.timeout(3500),
    })
  } catch (error) {
    log(
      'warn',
      `request failed for ${pathOf(url)}: ${errorMessage(error)}, ${fallback}`,
    )
    if (cached) return cached
    throw error
  }
  if (!response.ok) {
    log(
      'warn',
      `GitHub responded ${response.status} for ${pathOf(url)} ${rateLimit(response)}, ${fallback}`,
    )
    return cached ?? response
  }
  if (!cache) return response
  return store(cache, url, response)
}
