import {
  linkCommitHashes,
  renderMarkdown,
  replaceDashes,
} from '#lib/markdown/markdown.ts'
import { RELEASES_URL } from '#lib/releases.ts'
import { getReleases } from '#lib/server/github.ts'
import type { PageServerLoad } from './$types'

export const load: PageServerLoad = async () => {
  const releases = await getReleases()
  return {
    releasesUrl: RELEASES_URL,
    entries: releases.map((release) => ({
      id: release.id,
      tag: release.tag,
      product: release.product,
      version: release.version,
      name: replaceDashes(release.name),
      url: release.url,
      publishedAt: release.publishedAt,
      prerelease: release.prerelease,
      html: release.body.trim()
        ? renderMarkdown(
            replaceDashes(linkCommitHashes(release.body)),
            'release',
          ).html
        : '',
    })),
  }
}
