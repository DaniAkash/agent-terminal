import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { type DocLink, groupDocs } from '../docs/docs.nav'
import { type Heading, renderMarkdown } from '../markdown/markdown'

export type Doc = DocLink & {
  html: string
  headings: Heading[]
  text: string
  file: string
}

// The build runs from apps/website, locally and on Cloudflare.
const DOCS_DIR = resolve(process.cwd(), '../../docs')

function titleFromSlug(slug: string): string {
  const words = slug.replace(/-/g, ' ')
  return words.charAt(0).toUpperCase() + words.slice(1)
}

let cache: Doc[] | undefined

export function getDocs(): Doc[] {
  cache ??= readdirSync(DOCS_DIR)
    .filter((file) => file.toLowerCase().endsWith('.md'))
    .map((file) => {
      const slug = file.replace(/\.md$/i, '').toLowerCase()
      const rendered = renderMarkdown(
        readFileSync(join(DOCS_DIR, file), 'utf8'),
        'doc',
      )
      return {
        slug,
        file,
        title: rendered.title ?? titleFromSlug(slug),
        description: rendered.description,
        html: rendered.html,
        headings: rendered.headings,
        text: rendered.text,
      }
    })
  return cache
}

export function getDocGroups() {
  return groupDocs(
    getDocs().map(({ slug, title, description }) => ({
      slug,
      title,
      description,
    })),
  )
}
