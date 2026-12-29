import { error } from '@sveltejs/kit'
import { renderOgImage } from '#lib/server/og.ts'
import { getOgCards } from '#lib/server/og-cards.ts'
import type { EntryGenerator, RequestHandler } from './$types'

export const prerender = true

export const entries: EntryGenerator = () =>
  Object.keys(getOgCards()).map((key) => ({ key }))

export const GET: RequestHandler = async ({ params }) => {
  const card = getOgCards()[params.key]
  if (!card) error(404, 'No such card')
  return new Response(Buffer.from(await renderOgImage(card)), {
    headers: { 'content-type': 'image/png' },
  })
}
