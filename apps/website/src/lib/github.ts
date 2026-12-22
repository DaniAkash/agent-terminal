export const GITHUB_HEADERS = {
  Accept: 'application/vnd.github+json',
  // Cloudflare's fetch sends no User-Agent, and GitHub rejects requests without one.
  'User-Agent': 'agent-terminal.org',
}
