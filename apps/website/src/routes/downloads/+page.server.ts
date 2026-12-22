import { GITHUB_HEADERS } from '../../lib/github'
import { parseRelease, RELEASE_API } from '../../lib/releases'
import type { PageServerLoad } from './$types'

export const load: PageServerLoad = async ({ fetch, setHeaders }) => {
  try {
    const response = await fetch(RELEASE_API, {
      headers: GITHUB_HEADERS,
      signal: AbortSignal.timeout(3500),
    })
    if (!response.ok) throw new Error('GitHub release unavailable')
    const release = parseRelease(await response.json())
    if (!release) throw new Error('Invalid release data')
    setHeaders({ 'cache-control': 'public, max-age=300, s-maxage=300' })
    return { release }
  } catch {
    return { release: null }
  }
}
