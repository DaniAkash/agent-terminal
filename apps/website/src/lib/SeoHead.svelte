<script lang="ts">
import { page } from '$app/state'
import {
  canonicalPath,
  OG_IMAGE_HEIGHT,
  OG_IMAGE_WIDTH,
  ogImageKey,
  type PageMeta,
  pages,
  SITE_NAME,
  SITE_URL,
} from './seo'

let path = $derived(canonicalPath(page.url.pathname))
let meta = $derived(
  (page.data.meta as PageMeta | undefined) ?? pages[path] ?? null,
)
let canonical = $derived(`${SITE_URL}${path}`)
let ogBase = $derived((page.data.ogBase as string | undefined) ?? SITE_URL)
let image = $derived(
  `${ogBase}/og/${meta?.noindex ? 'home' : ogImageKey(path)}.png`,
)
let imageAlt = $derived(meta?.title ?? SITE_NAME)
let schema = $derived(
  meta?.article
    ? {
        '@context': 'https://schema.org',
        '@graph': [
          {
            '@type': 'TechArticle',
            '@id': `${canonical}#article`,
            headline: meta.article.breadcrumb,
            description: meta.description,
            url: canonical,
            image,
            inLanguage: 'en',
            articleSection: meta.article.section,
            isPartOf: { '@id': `${SITE_URL}/#website` },
            about: { '@id': `${SITE_URL}/#app` },
            publisher: {
              '@type': 'Organization',
              name: SITE_NAME,
              url: `${SITE_URL}/`,
              logo: `${SITE_URL}/agent-terminal-icon.svg`,
            },
          },
          {
            '@type': 'BreadcrumbList',
            itemListElement: [
              {
                '@type': 'ListItem',
                position: 1,
                name: 'Docs',
                item: `${SITE_URL}/docs`,
              },
              {
                '@type': 'ListItem',
                position: 2,
                name: meta.article.breadcrumb,
                item: canonical,
              },
            ],
          },
        ],
      }
    : path === '/'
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
              image,
              screenshot: `${SITE_URL}/screenshots/desktop-dark.webp`,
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
    <meta property="og:type" content={meta.article ? 'article' : 'website'}>
    <meta property="og:site_name" content={SITE_NAME}>
    <meta property="og:title" content={meta.title}>
    <meta property="og:description" content={meta.description}>
    <meta property="og:url" content={canonical}>
    <meta property="og:locale" content="en_US">
    <meta property="og:image" content={image}>
    <meta property="og:image:type" content="image/png">
    <meta property="og:image:width" content={String(OG_IMAGE_WIDTH)}>
    <meta property="og:image:height" content={String(OG_IMAGE_HEIGHT)}>
    <meta property="og:image:alt" content={imageAlt}>
    {#if meta.article}
      <meta property="article:section" content={meta.article.section}>
    {/if}
    <meta name="twitter:card" content="summary_large_image">
    <meta name="twitter:title" content={meta.title}>
    <meta name="twitter:description" content={meta.description}>
    <meta name="twitter:image" content={image}>
    <meta name="twitter:image:alt" content={imageAlt}>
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
