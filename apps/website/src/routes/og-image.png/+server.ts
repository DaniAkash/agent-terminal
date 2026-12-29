import { renderOgImage } from '#lib/server/og.ts'
import { getOgCards } from '#lib/server/og-cards.ts'
import type { RequestHandler } from './$types'

// Kept at the old path so links shared before per-page cards still show an image.
export const prerender = true

export const GET: RequestHandler = async () =>
  new Response(Buffer.from(await renderOgImage(getOgCards().home)), {
    headers: { 'content-type': 'image/png' },
  })
