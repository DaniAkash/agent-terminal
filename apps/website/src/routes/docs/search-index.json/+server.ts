import { json } from '@sveltejs/kit'
import { getDocs } from '#lib/server/docs.ts'
import type { RequestHandler } from './$types'

export const GET: RequestHandler = () =>
  json(
    getDocs().map((doc) => ({
      slug: doc.slug,
      title: doc.title,
      headings: doc.headings.map(({ text, id }) => ({ text, id })),
      text: doc.text,
    })),
  )

export const prerender = true
