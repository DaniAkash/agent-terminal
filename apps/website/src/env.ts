import { defineEnvVars } from '@sveltejs/kit/env'

const optional = (value: string | undefined) => value || undefined

// Read during the build only: every page is prerendered and nothing runs on a server.
export const variables = defineEnvVars({
  /** A read-only token lifts GitHub's limit from 60 to 5,000 requests an hour. */
  GITHUB_TOKEN: { schema: optional },
  /** Set to `1` to fail the build when releases cannot be fetched. */
  REQUIRE_RELEASES: { schema: optional },
  /** Set by Cloudflare Pages to the branch being built. */
  CF_PAGES_BRANCH: { schema: optional },
  /** Set by Cloudflare Pages to this deployment's own URL. */
  CF_PAGES_URL: { schema: optional },
})
