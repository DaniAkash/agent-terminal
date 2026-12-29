// Renders the prerendered /og page to static/og-image.png with agent-browser.
// Run after `bun run build` with `bun run preview` serving on the given port.
import { $ } from 'bun'
import { resolve } from 'node:path'

const port = Bun.argv[2] ?? '4173'
const out = resolve(import.meta.dir, '../static/og-image.png')

await $`agent-browser --session og-image set viewport 1200 630`
await $`agent-browser --session og-image set media light`
await $`agent-browser --session og-image open http://localhost:${port}/og`
await $`agent-browser --session og-image wait 800`
await $`agent-browser --session og-image screenshot ${out}`
await $`agent-browser --session og-image close`
