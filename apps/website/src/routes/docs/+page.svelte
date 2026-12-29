<script lang="ts">
import { ArrowRight } from 'phosphor-svelte'
import { onMount } from 'svelte'
import { goto } from '$app/navigation'
import { OLD_DOC_ANCHORS } from '#lib/docs/docs.nav.ts'
import type { PageProps } from './$types'

let { data }: PageProps = $props()

// The old single-page guide linked sections as /docs#installation; send those
// links to the page that now covers the section. The hash never reaches the server.
onMount(() => {
  const target = OLD_DOC_ANCHORS[window.location.hash.slice(1)]
  if (target) goto(target, { replaceState: true })
})
</script>
<main>
  <h1 class="text-fg-1 text-4xl font-semibold tracking-tight">Documentation</h1>
  <p class="text-fg-2 mt-3 max-w-xl text-lg">
    How to install Agent Terminal, work with projects and agents, and pair the
    companion app. These pages are built from the
    <a
      href="https://github.com/DaniAkash/agent-terminal/tree/main/apps/website/src/content/docs"
      rel="noreferrer"
      class="text-primary hover:underline"
      >docs folder</a
    >
    in the repository.
  </p>
  {#each data.groups as group}
    <section class="mt-12">
      <h2 class="text-ui-label text-fg-3 font-medium">{group.title}</h2>
      <ul class="mt-3 grid gap-3 sm:grid-cols-2">
        {#each group.docs as doc}
          <li>
            <a
              href={`/docs/${doc.slug}`}
              class="group border-line bg-surface-1 hover:bg-hover flex h-full flex-col rounded-lg border p-5 transition-colors"
            >
              <span
                class="text-fg-1 flex items-center justify-between gap-2 font-medium"
              >
                {doc.title}
                <ArrowRight
                  size={15}
                  class="text-fg-3 transition-transform group-hover:translate-x-0.5"
                />
              </span>
              <span class="text-fg-2 mt-1.5 line-clamp-3 text-sm"
                >{doc.description}</span
              >
            </a>
          </li>
        {/each}
      </ul>
    </section>
  {/each}
</main>
