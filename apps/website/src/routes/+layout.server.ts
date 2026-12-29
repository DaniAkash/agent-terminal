import { getStars } from '#lib/server/github.ts'
import type { LayoutServerLoad } from './$types'

export const load: LayoutServerLoad = async () => ({ stars: await getStars() })
