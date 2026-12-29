import adapter from '@sveltejs/adapter-static'
import { sveltekit } from '@sveltejs/kit/vite'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'

export default defineConfig({
  server: {
    allowedHosts: ['agent-terminal.org'],
  },
  plugins: [
    tailwindcss(),
    sveltekit({
      compilerOptions: {
        // Force runes mode for the project, except for libraries. Can be removed in svelte 6.
        runes: ({ filename }) =>
          filename.split(/[/\\]/).includes('node_modules') ? undefined : true,
      },
      adapter: adapter({ strict: true }),
      // Cloudflare Pages serves 404.html at any depth, so asset URLs must be root-relative.
      paths: { relative: false },
      prerender: { handleHttpError: 'fail', handleMissingId: 'fail' },
    }),
  ],
})
