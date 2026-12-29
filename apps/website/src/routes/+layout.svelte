<script lang="ts">
import './layout.css'
import SeoHead from '#lib/SeoHead.svelte'
import SiteFooter from '#lib/SiteFooter.svelte'
import SiteHeader from '#lib/SiteHeader.svelte'
import type { LayoutProps } from './$types'

let { children, data }: LayoutProps = $props()
</script>
<SeoHead />
<SiteHeader stars={data.stars} />
<div id="main">{@render children()}</div>
<SiteFooter />
