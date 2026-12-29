import { renderIconPng } from '#lib/server/og.ts'
import type { RequestHandler } from './$types'

export const prerender = true

export const GET: RequestHandler = () =>
  new Response(Buffer.from(renderIconPng(180)), {
    headers: { 'content-type': 'image/png' },
  })
