# Agent Terminal website

The public site for the open-source Agent Terminal project, at https://agent-terminal.org. Product source lives in this monorepo. Verify product claims against the code, the docs in `src/content/docs/` and the release notes rather than inventing features, platforms, prices or store availability.

## Stack and commands

- SvelteKit 3, Svelte 5 (runes), TypeScript, Vite, Tailwind CSS 4, `@sveltejs/adapter-static`. Imports use `#lib/...` with explicit `.ts` extensions.
- Bun for everything: `bun install`, `bun run dev`, `bun run check` (format, lint, typecheck, unit tests), `bun run build`.
- The site is fully static. Every route is prerendered and the adapter fails the build if one cannot be. Do not add server-only runtime features (form actions, non-prerendered endpoints, hooks that need a request).

## How content gets in

- `src/lib/server/github.ts` fetches all GitHub releases and the star count once per build. `GITHUB_TOKEN` (read-only) raises the rate limit. A failed fetch fails the build when `CF_PAGES_BRANCH=main` or `REQUIRE_RELEASES=1`, and falls back to an empty changelog otherwise.
- The docs are Markdown in `src/content/docs/*.md`, the only copy in the repo. `src/lib/server/docs.ts` loads them with `import.meta.glob` and renders them with `src/lib/markdown/markdown.ts` (marked + Prism). Links are written as on GitHub: another doc relative to the file (`agents.md#hooks`), any other repository file from the repository root (`/CONTRIBUTING.md`, sent to GitHub). An image a doc shows goes in `static/` and is linked as `/apps/website/static/<path>`, which the site serves as `/<path>`. Sidebar order lives in `src/lib/docs/docs.nav.ts`. The README and CONTRIBUTING link to the docs on the site, so keep heading anchors stable.
- `.github/workflows/website-rebuild.yml` calls the Cloudflare Pages deploy hook when a release is published.

## Design

- Colours, radii, motion and the chrome type scale come from `src/tokens.generated.css`, generated from `packages/core-ui/src/tokens` by `bun run tokens:generate` at the repo root (`check:tokens` fails if it is stale). Never edit it by hand.
- Light and dark follow the system, with a toggle that sets `data-theme`. Style with Tailwind utilities over the token colours (`bg-surface-1`, `text-fg-2`, `border-line`, `text-primary`); `layout.css` only holds the token mapping and styles for markup the markdown renderer emits.
- Fonts: system UI, Geist as fallback, JetBrains Mono for mono, as in the desktop app. Phosphor for UI icons, simple-icons and lobehub for brand marks.
- No em dashes or en dashes in copy. Release notes are normalised by `replaceDashes`.

## Project map

- `src/routes/+page.svelte` home; `agents/`, `downloads/`, `changelog/`, `privacy/` (legal copy: restyle freely, change wording only on request).
- `src/routes/docs/`: docs index, `[slug]` pages, `search-index.json`.
- `src/routes/sitemap.xml/`, `static/robots.txt`, `static/_headers` (noindex on `*.pages.dev`), `static/llms.txt`.
- `src/routes/og/` is the template for `static/og-image.png`: run `bun run build`, `bun run preview`, then `bun run og-image <port>`.
- `static/screenshots/`: product screenshots in light and dark, as webp.
