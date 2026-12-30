export type DocLink = { slug: string; title: string; description: string }

export type DocGroup = { title: string; docs: DocLink[] }

/** Sidebar order for `src/content/docs/*.md`. A doc not listed here still renders, under "More". */
export const DOC_GROUPS: { title: string; slugs: string[] }[] = [
  { title: 'Get started', slugs: ['getting-started', 'keyboard-shortcuts'] },
  {
    title: 'Using the app',
    slugs: [
      'projects-and-tabs',
      'agents',
      'program-icons',
      'program-status',
      'status-bar',
      'terminal-resume',
      'agent-usage',
    ],
  },
  { title: 'Companion', slugs: ['companion', 'push-notifications'] },
]

export function groupDocs(docs: DocLink[]): DocGroup[] {
  const bySlug = new Map(docs.map((doc) => [doc.slug, doc]))
  const listed = new Set(DOC_GROUPS.flatMap((group) => group.slugs))
  const groups = DOC_GROUPS.map((group) => ({
    title: group.title,
    docs: group.slugs.flatMap((slug) => bySlug.get(slug) ?? []),
  })).filter((group) => group.docs.length > 0)
  const rest = docs
    .filter((doc) => !listed.has(doc.slug))
    .sort((a, b) => a.title.localeCompare(b.title))
  return rest.length > 0 ? [...groups, { title: 'More', docs: rest }] : groups
}

/** The docs in sidebar order, for previous and next links. */
export function orderedDocs(groups: DocGroup[]): DocLink[] {
  return groups.flatMap((group) => group.docs)
}

/** Section ids of the old single-page guide, mapped to the doc that replaced each one. */
export const OLD_DOC_ANCHORS: Record<string, string> = {
  overview: '/docs/getting-started',
  installation: '/docs/getting-started#install',
  platforms: '/docs/getting-started#platforms-and-shells',
  projects: '/docs/projects-and-tabs',
  agents: '/docs/agents',
  'status-bar': '/docs/status-bar',
  'agent-usage': '/docs/agent-usage',
  mobile: '/docs/companion',
  shortcuts: '/docs/keyboard-shortcuts',
}
