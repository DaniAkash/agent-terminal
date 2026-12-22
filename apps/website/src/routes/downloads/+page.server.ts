import { fetchGitHub, GITHUB_CACHE_CONTROL } from '../../lib/github'
import { parseRelease, RELEASE_API } from '../../lib/releases'
import type { PageServerLoad } from './$types'

export const load: PageServerLoad = async ({ fetch, setHeaders }) => {
  try {
    const response = await fetchGitHub(fetch, RELEASE_API)
    if (!response.ok) throw new Error('GitHub release unavailable')
    const release = parseRelease(await response.json())
    if (!release) throw new Error('Invalid release data')
    setHeaders({ 'cache-control': GITHUB_CACHE_CONTROL })
    return { release }
  } catch {
    return { release: null }
  }
}
