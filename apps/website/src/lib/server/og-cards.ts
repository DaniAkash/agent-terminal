import { getDocGroups } from '#lib/server/docs.ts'
import type { OgCard } from '#lib/server/og.ts'
import { TAGLINE } from '#lib/seo.ts'

const PAGE_CARDS: Record<string, OgCard> = {
  home: {
    eyebrow: 'Free and open source',
    title: TAGLINE,
    subtitle:
      'See which agents are working, waiting or done, bring tabs back after a restart, and follow along from your phone.',
  },
  downloads: {
    eyebrow: 'Download',
    title: 'Download Agent Terminal',
    subtitle:
      'For Apple Silicon and Intel Macs, with a Homebrew cask and experimental Linux builds.',
  },
  agents: {
    eyebrow: 'Agents',
    title: 'Your coding agents, in one terminal',
    subtitle:
      'Claude Code, Codex, opencode, Amp, Kimi Code and more show their live state in the sidebar and status bar.',
  },
  docs: {
    eyebrow: 'Docs',
    title: 'Documentation',
    subtitle:
      'How to install Agent Terminal, work with projects and agents, and pair the companion app.',
  },
  changelog: {
    eyebrow: 'Changelog',
    title: 'Changelog',
    subtitle:
      'Every desktop and companion release, with its notes from GitHub.',
  },
  privacy: {
    eyebrow: 'Privacy',
    title: 'No servers. Nothing to collect.',
    subtitle:
      'What the desktop app and the phone companions keep on your device, and the few things that leave it.',
  },
}

/** Every Open Graph card the site prerenders, keyed by `ogImageKey(path)`. */
export function getOgCards(): Record<string, OgCard> {
  const docCards = getDocGroups().flatMap((group) =>
    group.docs.map(
      (doc) =>
        [
          `docs-${doc.slug}`,
          {
            eyebrow: `Docs / ${group.title}`,
            title: doc.title,
            subtitle: doc.description,
          },
        ] as const,
    ),
  )
  return { ...PAGE_CARDS, ...Object.fromEntries(docCards) }
}
