<script lang="ts">
import { page } from '$app/state'
import {
  canonicalPath,
  OG_IMAGE,
  type PageMeta,
  pages,
  SITE_NAME,
  SITE_URL,
  TAGLINE,
} from './seo'

let path = $derived(canonicalPath(page.url.pathname))
let meta = $derived(
  (page.data.meta as PageMeta | undefined) ?? pages[path] ?? null,
)
let canonical = $derived(`${SITE_URL}${path}`)
let schema = $derived(
  path === '/'
    ? {
        '@context': 'https://schema.org',
        '@graph': [
          {
            '@type': 'WebSite',
            '@id': `${SITE_URL}/#website`,
            url: `${SITE_URL}/`,
            name: SITE_NAME,
            inLanguage: 'en',
          },
          {
            '@type': 'SoftwareApplication',
            '@id': `${SITE_URL}/#app`,
            name: SITE_NAME,
            url: `${SITE_URL}/`,
            description: pages['/'].description,
            applicationCategory: 'DeveloperApplication',
            operatingSystem: 'macOS 13 or later, Linux (experimental)',
            isAccessibleForFree: true,
            downloadUrl: `${SITE_URL}/downloads`,
            softwareHelp: `${SITE_URL}/docs`,
            sameAs: 'https://github.com/DaniAkash/agent-terminal',
            license:
              'https://github.com/DaniAkash/agent-terminal/blob/main/LICENSE',
            offers: { '@type': 'Offer', price: 0, priceCurrency: 'USD' },
          },
        ],
      }
    : null,
)
</script>
<svelte:head>
  {#if meta}
    <title>{meta.title}</title>
    <meta name="description" content={meta.description}>
    <link rel="canonical" href={canonical}>
    <meta property="og:type" content="website">
    <meta property="og:site_name" content={SITE_NAME}>
    <meta property="og:title" content={meta.title}>
    <meta property="og:description" content={meta.description}>
    <meta property="og:url" content={canonical}>
    <meta property="og:image" content={OG_IMAGE}>
    <meta property="og:image:width" content="1200">
    <meta property="og:image:height" content="630">
    <meta property="og:image:alt" content={`${SITE_NAME}. ${TAGLINE}.`}>
    <meta name="twitter:card" content="summary_large_image">
    <meta name="twitter:title" content={meta.title}>
    <meta name="twitter:description" content={meta.description}>
    <meta name="twitter:image" content={OG_IMAGE}>
  {/if}
  {#if !meta || meta.noindex}
    <meta name="robots" content="noindex, nofollow">
  {/if}
  <link rel="describedby" type="text/markdown" href="/llms.txt">
  <meta
    name="theme-color"
    content="#ffffff"
    media="(prefers-color-scheme: light)"
  >
  <meta
    name="theme-color"
    content="#0e0f10"
    media="(prefers-color-scheme: dark)"
  >
  {#if schema}
    {@html `<script type="application/ld+json">${JSON.stringify(schema).replace(/</g, '\\u003c')}</script>`}
  {/if}
</svelte:head>
