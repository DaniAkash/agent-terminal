import { SITE_URL } from '#lib/seo.ts'
import { getDocs } from '#lib/server/docs.ts'
import type { RequestHandler } from './$types'

const STATIC_PATHS = [
  '/',
  '/downloads',
  '/agents',
  '/docs',
  '/changelog',
  '/privacy',
]

export const GET: RequestHandler = () => {
  const paths = [
    ...STATIC_PATHS,
    ...getDocs().map((doc) => `/docs/${doc.slug}`),
  ]
  const body = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${paths.map((path) => `  <url><loc>${SITE_URL}${path}</loc></url>`).join('\n')}
</urlset>
`
  return new Response(body, { headers: { 'content-type': 'application/xml' } })
}

export const prerender = true
