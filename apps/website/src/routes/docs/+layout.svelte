<script lang="ts">
import { page } from '$app/state'
import DocsSearch from '#lib/docs/DocsSearch.svelte'
import type { LayoutProps } from './$types'

let { children, data }: LayoutProps = $props()
let current = $derived(page.url.pathname.replace(/^\/docs\/?/, ''))
</script>
<div
  class="mx-auto grid max-w-6xl gap-10 px-4 pt-10 sm:px-6 md:grid-cols-[220px_minmax(0,1fr)] md:pt-14"
>
  <aside
    class="md:sticky md:top-20 md:max-h-[calc(100dvh-6rem)] md:self-start md:overflow-y-auto"
  >
    <DocsSearch />
    <details class="group mt-4 md:hidden">
      <summary
        class="border-line text-fg-1 flex cursor-pointer list-none items-center justify-between rounded-md border px-3 py-2 text-sm [&::-webkit-details-marker]:hidden"
      >
        Browse the docs
        <span class="text-fg-3 group-open:rotate-180" aria-hidden="true"
          >▾</span
        >
      </summary>
      {@render nav()}
    </details>
    <div class="hidden md:block">{@render nav()}</div>
  </aside>
  <div class="min-w-0">{@render children()}</div>
</div>

{#snippet nav()}
  <nav aria-label="Documentation" class="mt-6 grid gap-6">
    <a
      href="/docs"
      aria-current={current === '' ? 'page' : undefined}
      class="text-fg-2 hover:bg-hover hover:text-fg-1 aria-[current=page]:bg-selected aria-[current=page]:text-fg-1 -mb-2 rounded-md px-2 py-1 text-sm"
      >Overview</a
    >
    {#each data.groups as group}
      <div>
        <h2 class="text-ui-label text-fg-3 px-2 font-medium">{group.title}</h2>
        <ul class="mt-2 grid gap-0.5">
          {#each group.docs as doc}
            <li>
              <a
                href={`/docs/${doc.slug}`}
                aria-current={current === doc.slug ? 'page' : undefined}
                class="text-fg-2 hover:bg-hover hover:text-fg-1 aria-[current=page]:bg-selected aria-[current=page]:text-fg-1 block rounded-md px-2 py-1 text-sm aria-[current=page]:font-medium"
                >{doc.title}</a
              >
            </li>
          {/each}
        </ul>
      </div>
    {/each}
  </nav>
{/snippet}
