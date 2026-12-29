import type { PageMeta } from '#lib/seo.ts'
import type { PageLoad } from './$types'

export const load: PageLoad = () => {
  const meta: PageMeta = {
    title: 'Page not found | Agent Terminal',
    description: 'This page does not exist on agent-terminal.org.',
    noindex: true,
  }
  return { meta }
}
