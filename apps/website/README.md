# agent-terminal.org

The Agent Terminal website: a static SvelteKit site with the docs in `src/content/docs/` rendered in and a changelog built from GitHub releases. See `AGENTS.md` for how it is put together.

```sh
bun install
bun run dev      # local dev server
bun run check    # format, lint, typecheck and unit tests
bun run build    # static output in build/
```

Set `GITHUB_TOKEN` to a read-only token when building to avoid GitHub's unauthenticated rate limit.
