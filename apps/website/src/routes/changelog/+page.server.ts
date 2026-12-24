import { fetchGitHub, GITHUB_CACHE_CONTROL } from '../../lib/github'
import type { PageServerLoad } from './$types'

export const load: PageServerLoad = async ({ fetch, setHeaders }) => {
  try {
    const response = await fetchGitHub(
      fetch,
      'https://api.github.com/repos/DaniAkash/agent-terminal/releases?per_page=5&page=1',
    )
    if (!response.ok) return { initialReleases: [], initialHasMore: false }
    const releases = await response.json()
    if (!Array.isArray(releases))
      return { initialReleases: [], initialHasMore: false }
    setHeaders({ 'cache-control': GITHUB_CACHE_CONTROL })
    return {
      initialReleases: releases.filter((release) => !release.draft),
      initialHasMore:
        response.headers.get('Link')?.includes('rel="next"') ??
        releases.length === 5,
    }
  } catch {
    return { initialReleases: [], initialHasMore: false }
  }
}
