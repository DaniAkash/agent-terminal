<script lang="ts">
import { ArrowUpRight } from 'phosphor-svelte'
import { formatDate } from '#lib/releases.ts'
import type { PageProps } from './$types'

let { data }: PageProps = $props()

type Filter = 'all' | 'desktop' | 'companion'
const filters: { value: Filter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'desktop', label: 'Desktop' },
  { value: 'companion', label: 'Companion' },
]
let filter = $state<Filter>('all')
let latestDesktop = $derived(
  data.entries.find((entry) => entry.product === 'desktop' && !entry.prerelease)
    ?.id,
)
let latestCompanion = $derived(
  data.entries.find(
    (entry) => entry.product === 'companion' && !entry.prerelease,
  )?.id,
)
const OPEN_COUNT = 2
</script>

<main class="mx-auto max-w-4xl px-4 pt-14 sm:px-6 md:pt-20">
  <h1 class="text-fg-1 text-4xl font-semibold tracking-tight md:text-5xl">
    Changelog
  </h1>
  <p class="text-fg-2 mt-4 max-w-xl text-lg">
    Every desktop and companion release, with its notes from GitHub. This page
    is rebuilt each time a release is published.
  </p>
  <a
    href={data.releasesUrl}
    rel="noreferrer"
    class="text-primary mt-4 inline-flex items-center gap-1 text-sm font-medium hover:underline"
    >Releases on GitHub <ArrowUpRight size={14} /></a
  >

  {#if data.entries.length === 0}
    <div class="border-line bg-surface-1 text-fg-2 mt-12 rounded-lg border p-8">
      Release notes could not be loaded for this build.
      <a href={data.releasesUrl} class="text-primary hover:underline"
        >See every release on GitHub</a
      >.
    </div>
  {:else}
    <fieldset
      class="border-line bg-surface-1 mt-10 flex w-fit rounded-md border p-0.5"
    >
      <legend class="sr-only">Show releases for</legend>
      {#each filters as option}
        <button
          type="button"
          aria-pressed={filter === option.value}
          onclick={() => (filter = option.value)}
          class="text-fg-2 hover:text-fg-1 aria-pressed:bg-surface-raised aria-pressed:text-fg-1 aria-pressed:shadow-popover rounded-sm px-3 py-1 text-sm transition-colors"
        >
          {option.label}
        </button>
      {/each}
    </fieldset>

    <ol class="border-line mt-8 border-l">
      {#each data.entries as entry, index (entry.id)}
        <li
          class="relative pb-10 pl-6 md:pl-8"
          hidden={filter !== 'all' && filter !== entry.product}
        >
          <span
            class={`absolute top-2 -left-[5px] size-[9px] rounded-full border ${
              entry.id === latestDesktop || entry.id === latestCompanion
                ? 'border-primary bg-primary'
                : 'border-line bg-surface-0'
            }`}
            aria-hidden="true"
          ></span>
          <details open={index < OPEN_COUNT} class="group">
            <summary
              class="flex cursor-pointer list-none flex-wrap items-baseline gap-x-3 gap-y-1 [&::-webkit-details-marker]:hidden"
            >
              <h2 class="text-fg-1 text-xl font-semibold">
                {entry.product === 'companion' ? 'Companion' : 'Desktop'}
                {entry.version}
              </h2>
              <time
                datetime={entry.publishedAt ?? undefined}
                class="text-fg-3 text-sm"
                >{formatDate(entry.publishedAt)}</time
              >
              {#if entry.id === latestDesktop || entry.id === latestCompanion}
                <span
                  class="bg-primary-soft text-ui-caption text-primary rounded-full px-2 py-0.5 font-medium"
                  >Latest</span
                >
              {/if}
              {#if entry.prerelease}
                <span
                  class="border-line text-ui-caption text-fg-2 rounded-full border px-2 py-0.5"
                  >Pre-release</span
                >
              {/if}
              <span class="text-fg-3 text-sm group-open:hidden"
                >Show notes</span
              >
            </summary>
            {#if entry.name !== entry.tag}
              <p class="text-fg-2 mt-1">{entry.name}</p>
            {/if}
            <div
              class="prose prose-tokens prose-headings:text-base prose-h3:mt-6 prose-li:my-0 prose-ul:my-2 mt-4 max-w-none text-[15px] [&_li_p]:my-0.5"
            >
              {#if entry.html}
                {@html entry.html}
              {:else}
                <p>This release has no notes.</p>
              {/if}
            </div>
            <a
              href={entry.url}
              rel="noreferrer"
              class="text-fg-2 hover:text-fg-1 mt-3 inline-flex items-center gap-1 text-sm"
              >{entry.tag}
              on GitHub <ArrowUpRight size={13} /></a
            >
          </details>
        </li>
      {/each}
    </ol>
  {/if}
</main>
