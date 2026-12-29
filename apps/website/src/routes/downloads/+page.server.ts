import { downloadOptions, latestStable } from '#lib/releases.ts'
import { getReleases } from '#lib/server/github.ts'
import type { PageServerLoad } from './$types'

export const load: PageServerLoad = async () => {
  const releases = await getReleases()
  const desktop = latestStable(releases, 'desktop')
  const companion = latestStable(releases, 'companion')
  return {
    desktop: desktop
      ? {
          version: desktop.version,
          url: desktop.url,
          publishedAt: desktop.publishedAt,
        }
      : null,
    companionVersion: companion?.version ?? null,
    options: downloadOptions(desktop),
  }
}
