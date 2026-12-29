import { error } from '@sveltejs/kit'
import { orderedDocs } from '#lib/docs/docs.nav.ts'
import { getDocGroups, getDocs } from '#lib/server/docs.ts'
import type { PageMeta } from '#lib/seo.ts'
import type { EntryGenerator, PageServerLoad } from './$types'

export const entries: EntryGenerator = () =>
  getDocs().map((doc) => ({ slug: doc.slug }))

export const load: PageServerLoad = ({ params }) => {
  const doc = getDocs().find((item) => item.slug === params.slug)
  if (!doc) error(404, 'No such doc')
  const groups = getDocGroups()
  const order = orderedDocs(groups)
  const section =
    groups.find((group) => group.docs.some((item) => item.slug === doc.slug))
      ?.title ?? 'Docs'
  const index = order.findIndex((item) => item.slug === doc.slug)
  return {
    doc: {
      slug: doc.slug,
      editUrl: doc.editUrl,
      sourceUrl: doc.sourceUrl,
      title: doc.title,
      html: doc.html,
      headings: doc.headings.filter((heading) => heading.depth <= 3),
    },
    previous: index > 0 ? order[index - 1] : null,
    next: index >= 0 && index < order.length - 1 ? order[index + 1] : null,
    meta: {
      title: `${doc.title} | Agent Terminal docs`,
      description: doc.description,
      article: { section, breadcrumb: doc.title },
    } satisfies PageMeta,
  }
}
