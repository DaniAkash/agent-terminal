<script lang="ts">
import { TAGLINE } from '#lib/seo.ts'
</script>
<div
  class="bg-surface-0 text-fg-1 flex h-[630px] w-[1200px] flex-col justify-between overflow-hidden p-16"
>
  <div class="flex items-center gap-3">
    <img src="/agent-terminal-icon.svg" alt="" width="48" height="48">
    <span class="text-2xl font-semibold tracking-tight">Agent Terminal</span>
  </div>
  <div class="grid grid-cols-[1fr_440px] items-end gap-10">
    <div>
      <h1
        class="text-[64px] leading-[1.05] font-semibold tracking-tight text-balance"
      >
        {TAGLINE}
      </h1>
      <p class="text-fg-2 mt-6 font-mono text-xl">
        Free and MIT licensed. macOS and Linux.
      </p>
    </div>
    <div
      class="border-line shadow-dialog -mr-40 -mb-40 overflow-hidden rounded-lg border"
    >
      <img
        src="/screenshots/desktop-light.webp"
        alt=""
        width="800"
        height="500"
      >
    </div>
  </div>
</div>
