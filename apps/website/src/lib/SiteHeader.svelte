<script lang="ts">
import { List, Star, X } from 'phosphor-svelte'
import { siGithub } from 'simple-icons'
import { page } from '$app/state'
import ThemeToggle from './ThemeToggle.svelte'

let { stars }: { stars: number | null } = $props()
let menuOpen = $state(false)

const links = [
  { label: 'Features', href: '/#features' },
  { label: 'Agents', href: '/agents' },
  { label: 'Docs', href: '/docs' },
  { label: 'Changelog', href: '/changelog' },
  { label: 'Download', href: '/downloads' },
]

function isActive(href: string) {
  if (href.startsWith('/#')) return false
  return page.url.pathname === href || page.url.pathname.startsWith(`${href}/`)
}

const compact = new Intl.NumberFormat('en', {
  notation: 'compact',
  maximumFractionDigits: 1,
})
</script>
<svelte:window
  onkeydown={(event) => {
    if (event.key === 'Escape') menuOpen = false
  }}
/>
<header
  class="border-line bg-surface-0/85 supports-[not(backdrop-filter:blur(0))]:bg-surface-0 sticky top-0 z-40 border-b backdrop-blur-md"
>
  <a
    href="#main"
    class="bg-surface-raised sr-only rounded-md px-3 py-2 text-sm focus:not-sr-only focus:absolute focus:top-3 focus:left-3"
    >Skip to content</a
  >
  <div class="mx-auto flex h-14 max-w-6xl items-center gap-6 px-4 sm:px-6">
    <a
      href="/"
      class="text-fg-1 flex shrink-0 items-center gap-2 font-semibold"
      aria-label="Agent Terminal home"
    >
      <img src="/agent-terminal-icon.svg" alt="" width="24" height="24">
      <span class="text-[15px] tracking-tight">Agent Terminal</span>
    </a>
    <nav aria-label="Main" class="hidden md:block">
      <ul class="flex items-center gap-1">
        {#each links as link}
          <li>
            <a
              href={link.href}
              aria-current={isActive(link.href) ? 'page' : undefined}
              class="text-fg-2 hover:bg-hover hover:text-fg-1 aria-[current=page]:text-fg-1 aria-[current=page]:bg-selected rounded-md px-3 py-1.5 text-sm transition-colors"
              >{link.label}</a
            >
          </li>
        {/each}
      </ul>
    </nav>
    <div class="ml-auto flex items-center gap-1">
      <a
        href="https://github.com/DaniAkash/agent-terminal"
        rel="noreferrer"
        class="text-fg-2 hover:bg-hover hover:text-fg-1 hidden h-9 items-center gap-2 rounded-md px-3 text-sm transition-colors sm:inline-flex"
      >
        <span class="size-4 fill-current" aria-hidden="true"
          >{@html siGithub.svg}</span
        >
        <span>GitHub</span>
        {#if stars !== null}
          <span
            class="text-ui-label text-fg-3 inline-flex items-center gap-1 font-mono"
            ><Star size={12} weight="fill" />{compact.format(stars)}<span
              class="sr-only"
            >
              stars</span
            ></span
          >
        {/if}
      </a>
      <ThemeToggle />
      <button
        type="button"
        class="text-fg-2 hover:bg-hover inline-flex size-9 items-center justify-center rounded-md md:hidden"
        aria-expanded={menuOpen}
        aria-controls="mobile-menu"
        aria-label={menuOpen ? 'Close menu' : 'Open menu'}
        onclick={() => (menuOpen = !menuOpen)}
      >
        {#if menuOpen}
          <X size={18} />
        {:else}
          <List size={18} />
        {/if}
      </button>
    </div>
  </div>
  {#if menuOpen}
    <nav
      id="mobile-menu"
      aria-label="Mobile"
      class="border-line bg-surface-0 border-t px-4 py-3 md:hidden"
    >
      <ul class="grid gap-1">
        {#each links as link}
          <li>
            <a
              href={link.href}
              onclick={() => (menuOpen = false)}
              aria-current={isActive(link.href) ? 'page' : undefined}
              class="text-fg-1 hover:bg-hover aria-[current=page]:bg-selected block rounded-md px-3 py-2.5 text-[15px]"
              >{link.label}</a
            >
          </li>
        {/each}
        <li>
          <a
            href="https://github.com/DaniAkash/agent-terminal"
            rel="noreferrer"
            class="text-fg-1 hover:bg-hover block rounded-md px-3 py-2.5 text-[15px]"
            >GitHub</a
          >
        </li>
      </ul>
    </nav>
  {/if}
</header>
