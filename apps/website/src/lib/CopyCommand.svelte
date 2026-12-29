<script lang="ts">
import { Check, Copy } from 'phosphor-svelte'

let { command, class: className = '' }: { command: string; class?: string } =
  $props()
let copied = $state(false)
let timer: ReturnType<typeof setTimeout> | undefined

async function copy() {
  await navigator.clipboard.writeText(command)
  copied = true
  clearTimeout(timer)
  timer = setTimeout(() => (copied = false), 2000)
}
</script>
<div
  class={`border-line bg-surface-1 flex min-w-0 items-center gap-3 rounded-md border py-1.5 pr-1.5 pl-3 font-mono text-[13px] ${className}`}
>
  <span class="text-fg-3 select-none" aria-hidden="true">$</span>
  <code class="text-fg-1 min-w-0 flex-1 truncate">{command}</code>
  <button
    type="button"
    onclick={copy}
    class="text-fg-2 hover:bg-hover hover:text-fg-1 active:bg-pressed inline-flex size-7 shrink-0 items-center justify-center rounded-sm transition-colors"
    aria-label="Copy command"
  >
    {#if copied}
      <Check size={15} />
    {:else}
      <Copy size={15} />
    {/if}
  </button>
  <span class="sr-only" aria-live="polite">{copied ? 'Copied' : ''}</span>
</div>
