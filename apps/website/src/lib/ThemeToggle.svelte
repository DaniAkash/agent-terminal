<script lang="ts">
import { Desktop, Moon, Sun } from 'phosphor-svelte'
import { onMount } from 'svelte'

type Choice = 'system' | 'light' | 'dark'
const KEY = 'agent-terminal-theme'
const ORDER: Choice[] = ['system', 'light', 'dark']
const LABEL: Record<Choice, string> = {
  system: 'Theme: match system',
  light: 'Theme: light',
  dark: 'Theme: dark',
}

let choice = $state<Choice>('system')

onMount(() => {
  const saved = localStorage.getItem(KEY)
  if (saved === 'light' || saved === 'dark') choice = saved
})

function cycle() {
  choice = ORDER[(ORDER.indexOf(choice) + 1) % ORDER.length]
  const root = document.documentElement
  if (choice === 'system') {
    localStorage.removeItem(KEY)
    delete root.dataset.theme
  } else {
    localStorage.setItem(KEY, choice)
    root.dataset.theme = choice
  }
}
</script>
<button
  type="button"
  onclick={cycle}
  class="text-fg-2 hover:bg-hover hover:text-fg-1 active:bg-pressed inline-flex size-9 items-center justify-center rounded-md transition-colors"
  aria-label={`${LABEL[choice]}. Switch theme`}
  title={LABEL[choice]}
>
  {#if choice === 'light'}
    <Sun size={18} />
  {:else if choice === 'dark'}
    <Moon size={18} />
  {:else}
    <Desktop size={18} />
  {/if}
</button>
