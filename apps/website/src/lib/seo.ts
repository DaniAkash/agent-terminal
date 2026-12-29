export const SITE_URL = 'https://agent-terminal.org'
export const SITE_NAME = 'Agent Terminal'
export const TAGLINE = 'The open-source terminal for AI coding agents'
export const OG_IMAGE_WIDTH = 1200
export const OG_IMAGE_HEIGHT = 630

export type PageMeta = {
  title: string
  description: string
  noindex?: boolean
  /** Docs pages are articles to Open Graph and schema.org; everything else is a website page. */
  article?: { section: string; breadcrumb: string }
}

export const pages: Record<string, PageMeta> = {
  '/': {
    title: `${SITE_NAME}: the open-source terminal for AI coding agents`,
    description:
      'See which agents are working, waiting or done, bring tabs back after a restart, and follow along from your phone. Free and open source for macOS and Linux.',
  },
  '/downloads': {
    title: 'Download Agent Terminal for macOS and Linux',
    description:
      'Get the latest Agent Terminal release: DMGs for Apple Silicon and Intel Macs, the Homebrew cask, and experimental AppImage, Debian and RPM builds for Linux.',
  },
  '/agents': {
    title: 'Supported coding agents | Agent Terminal',
    description:
      'Claude Code, Codex, opencode, Amp, Kimi Code and more show live state in Agent Terminal. See how each agent connects and which ones come back after a restart.',
  },
  '/docs': {
    title: 'Documentation | Agent Terminal',
    description:
      'Guides for Agent Terminal: installing, projects and tabs, agent status, terminal resume, usage limits, the companion app and phone notifications.',
  },
  '/changelog': {
    title: 'Changelog | Agent Terminal',
    description:
      'Every Agent Terminal desktop and companion release with its notes from GitHub, rebuilt after each release.',
  },
  '/privacy': {
    title: 'Privacy Policy for Agent Terminal',
    description:
      'Agent Terminal runs no servers, accounts, or analytics. See what the desktop app and the phone companions keep on your device, and the few things that leave it.',
  },
}

export function canonicalPath(pathname: string): string {
  return pathname.replace(/\/$/, '') || '/'
}

/** The prerendered card for a page: `/` is `home`, `/docs/companion` is `docs-companion`. */
export function ogImageKey(path: string): string {
  return path === '/' ? 'home' : path.slice(1).replace(/\//g, '-')
}
