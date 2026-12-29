<script lang="ts">
import './layout.css'
import SeoHead from '#lib/SeoHead.svelte'
import SiteFooter from '#lib/SiteFooter.svelte'
import SiteHeader from '#lib/SiteHeader.svelte'
import { page } from '$app/state'
import type { LayoutProps } from './$types'

let { children, data }: LayoutProps = $props()
let bare = $derived(page.url.pathname === '/og')
</script>
<SeoHead />
{#if bare}
  {@render children()}
{:else}
  <SiteHeader stars={data.stars} />
  <div id="main">{@render children()}</div>
  <SiteFooter />
{/if}
