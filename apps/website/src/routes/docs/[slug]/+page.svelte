<script lang="ts">
import { ArrowLeft, ArrowRight, PencilSimple } from 'phosphor-svelte'
import type { PageProps } from './$types'

let { data }: PageProps = $props()
const REPO = 'https://github.com/DaniAkash/agent-terminal'
</script>
<div class="grid gap-10 xl:grid-cols-[minmax(0,1fr)_200px]">
  <main class="min-w-0">
    <article>
      <h1 class="text-fg-1 text-4xl font-semibold tracking-tight text-balance">
        {data.doc.title}
      </h1>
      <div
        class="prose prose-tokens prose-headings:font-semibold prose-headings:tracking-tight prose-a:underline-offset-2 prose-pre:bg-surface-1 mt-8 max-w-[72ch]"
      >
        {@html data.doc.html}
      </div>
    </article>
    <div
      class="border-line mt-12 flex flex-wrap gap-x-6 gap-y-2 border-t pt-6 text-sm"
    >
      <a
        href={`${REPO}/edit/main/docs/${data.doc.file}`}
        rel="noreferrer"
        class="text-fg-2 hover:text-fg-1 inline-flex items-center gap-1.5"
        ><PencilSimple size={15} />
        Edit this page on GitHub</a
      >
      <a
        href={`${REPO}/blob/main/docs/${data.doc.file}`}
        rel="noreferrer"
        class="text-fg-2 hover:text-fg-1"
        >View the markdown</a
      >
    </div>
    <nav aria-label="Previous and next" class="mt-8 grid gap-3 sm:grid-cols-2">
      {#if data.previous}
        <a
          href={`/docs/${data.previous.slug}`}
          class="border-line hover:bg-hover rounded-lg border p-4"
        >
          <span class="text-ui-label text-fg-3 flex items-center gap-1"
            ><ArrowLeft size={12} />
            Previous</span
          >
          <span class="text-fg-1 mt-1 block font-medium"
            >{data.previous.title}</span
          >
        </a>
      {:else}
        <span></span>
      {/if}
      {#if data.next}
        <a
          href={`/docs/${data.next.slug}`}
          class="border-line hover:bg-hover rounded-lg border p-4 text-right"
        >
          <span
            class="text-ui-label text-fg-3 flex items-center justify-end gap-1"
            >Next <ArrowRight size={12} /></span
          >
          <span class="text-fg-1 mt-1 block font-medium"
            >{data.next.title}</span
          >
        </a>
      {/if}
    </nav>
  </main>
  {#if data.doc.headings.length > 1}
    <aside class="hidden xl:block">
      <nav aria-label="On this page" class="sticky top-20">
        <h2 class="text-ui-label text-fg-3 font-medium">On this page</h2>
        <ul class="mt-3 grid gap-1.5 text-sm">
          {#each data.doc.headings as heading}
            <li class={heading.depth === 3 ? 'pl-3' : ''}>
              <a href={`#${heading.id}`} class="text-fg-2 hover:text-fg-1"
                >{heading.text}</a
              >
            </li>
          {/each}
        </ul>
      </nav>
    </aside>
  {/if}
</div>
