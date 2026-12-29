<script lang="ts">
import { ArrowRight } from 'phosphor-svelte'
</script>
<main class="mx-auto max-w-6xl px-4 pt-20 pb-8 sm:px-6 md:pt-28">
  <p class="text-ui-label text-primary font-mono font-medium">404</p>
  <h1
    class="text-fg-1 mt-4 text-4xl leading-[1.08] font-semibold tracking-tight text-balance sm:text-5xl"
  >
    This page does not exist
  </h1>
  <p class="text-fg-2 mt-5 max-w-xl text-lg leading-relaxed text-pretty">
    The link may be old, or the page may have moved. Start from the home page,
    or find what you need in the docs.
  </p>
  <div class="mt-8 flex flex-col gap-3 sm:flex-row sm:items-center">
    <a
      href="/"
      class="bg-primary text-primary-foreground inline-flex h-10 items-center justify-center gap-2 rounded-md px-4 text-sm font-medium whitespace-nowrap transition-[filter,transform] hover:brightness-110 active:translate-y-px"
      >Go to the home page</a
    >
    <a
      href="/docs"
      class="border-line bg-surface-0 text-fg-1 hover:bg-hover inline-flex h-10 items-center justify-center gap-1 rounded-md border px-4 text-sm font-medium transition-colors"
      >Browse the docs <ArrowRight size={14} aria-hidden="true" /></a
    >
  </div>
</main>
