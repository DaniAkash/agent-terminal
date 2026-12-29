import { CF_PAGES_BRANCH, CF_PAGES_URL } from '$app/env/private'
import { SITE_URL } from '#lib/seo.ts'
import { getStars } from '#lib/server/github.ts'
import type { LayoutServerLoad } from './$types'

// Preview builds point share images at their own deployment, since production
// does not have them yet. Canonical URLs always stay on production.
function ogBase(): string {
  return CF_PAGES_BRANCH && CF_PAGES_BRANCH !== 'main' && CF_PAGES_URL
    ? CF_PAGES_URL
    : SITE_URL
}

export const load: LayoutServerLoad = async () => ({
  stars: await getStars(),
  ogBase: ogBase(),
})
