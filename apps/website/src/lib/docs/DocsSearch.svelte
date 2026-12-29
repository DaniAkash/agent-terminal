<script lang="ts">
import { MagnifyingGlass } from 'phosphor-svelte'
import { type SearchEntry, type SearchResult, searchDocs } from './docs.search'

let query = $state('')
let index = $state<SearchEntry[] | null>(null)
let failed = $state(false)
let results = $derived<SearchResult[]>(index ? searchDocs(index, query) : [])

async function loadIndex() {
  if (index || failed) return
  try {
    const response = await fetch('/docs/search-index.json')
    index = response.ok ? await response.json() : null
    failed = !response.ok
  } catch {
    failed = true
  }
}
</script>
<search class="relative">
  <label for="docs-search" class="sr-only">Search the docs</label>
  <div class="relative">
    <MagnifyingGlass
      size={15}
      class="text-fg-3 pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2"
    />
    <input
      id="docs-search"
      type="search"
      bind:value={query}
      onfocus={loadIndex}
      placeholder="Search docs"
      autocomplete="off"
      class="border-line bg-surface-0 text-fg-1 placeholder:text-fg-3 focus:border-primary h-9 w-full rounded-md border pr-2 pl-8 text-sm focus:ring-0 focus:outline-none"
    >
  </div>
  {#if query.trim()}
    <section
      class="border-line bg-surface-raised shadow-dialog absolute inset-x-0 top-11 z-30 max-h-96 overflow-y-auto rounded-lg border p-1 md:w-[420px]"
      aria-live="polite"
      aria-label="Search results"
    >
      {#if failed}
        <p class="text-fg-2 px-3 py-2 text-sm">
          Search is unavailable right now.
        </p>
      {:else if !index}
        <p class="text-fg-2 px-3 py-2 text-sm">Loading…</p>
      {:else if results.length === 0}
        <p class="text-fg-2 px-3 py-2 text-sm">
          No docs match “{query.trim()}”.
        </p>
      {:else}
        <ul>
          {#each results as result}
            <li>
              <a
                href={result.href}
                onclick={() => (query = '')}
                class="hover:bg-hover focus:bg-hover block rounded-md px-3 py-2"
              >
                <span class="text-fg-1 block text-sm font-medium">
                  {result.title}
                  {#if result.heading}
                    <span class="text-fg-3"> / {result.heading}</span>
                  {/if}
                </span>
                <span class="text-ui-label text-fg-2 mt-0.5 line-clamp-2 block"
                  >{result.snippet}</span
                >
              </a>
            </li>
          {/each}
        </ul>
      {/if}
    </section>
  {/if}
</search>
