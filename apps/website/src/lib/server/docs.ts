import { type DocLink, groupDocs } from '#lib/docs/docs.nav.ts'
import {
  DOCS_PATH,
  type Heading,
  REPO_URL,
  renderMarkdown,
} from '#lib/markdown/markdown.ts'
import { addRetinaImageSizes, readStaticFile } from '#lib/server/image-size.ts'

export type Doc = DocLink & {
  html: string
  headings: Heading[]
  text: string
  editUrl: string
  sourceUrl: string
}

const sources = import.meta.glob<string>('/src/content/docs/*.md', {
  query: '?raw',
  import: 'default',
  eager: true,
})

function titleFromSlug(slug: string): string {
  const words = slug.replace(/-/g, ' ')
  return words.charAt(0).toUpperCase() + words.slice(1)
}

let cache: Doc[] | undefined

export function getDocs(): Doc[] {
  cache ??= Object.entries(sources).map(([path, source]) => {
    const file = path.slice(path.lastIndexOf('/') + 1)
    const slug = file.replace(/\.md$/i, '').toLowerCase()
    const rendered = renderMarkdown(source, 'doc')
    return {
      slug,
      title: rendered.title ?? titleFromSlug(slug),
      description: rendered.description,
      html: addRetinaImageSizes(rendered.html, readStaticFile),
      headings: rendered.headings,
      text: rendered.text,
      editUrl: `${REPO_URL}/edit/main/${DOCS_PATH}/${file}`,
      sourceUrl: `${REPO_URL}/blob/main/${DOCS_PATH}/${file}`,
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
