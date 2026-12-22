export const GITHUB_CACHE_CONTROL = 'public, max-age=300, s-maxage=300'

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

export async function fetchGitHub(
  fetch: typeof globalThis.fetch,
  url: string,
): Promise<Response> {
  const cache = edgeCache()
  const cached = await cache?.match(url).catch(() => undefined)
  if (cached) return cached

  const response = await fetch(url, {
    headers: GITHUB_HEADERS,
    signal: AbortSignal.timeout(3500),
  })
  if (!response.ok || !cache) return response

  const headers = new Headers({
    'cache-control': GITHUB_CACHE_CONTROL,
    'content-type': response.headers.get('content-type') ?? 'application/json',
  })
  const link = response.headers.get('Link')
  if (link) headers.set('Link', link)
  const fresh = new Response(await response.text(), { headers })
  await cache.put(url, fresh.clone()).catch(() => undefined)
  return fresh
}
