<script lang="ts">
const columns = [
  {
    title: 'Product',
    links: [
      { label: 'Download', href: '/downloads' },
      { label: 'Agents', href: '/agents' },
      { label: 'Changelog', href: '/changelog' },
      { label: 'Documentation', href: '/docs' },
    ],
  },
  {
    title: 'Project',
    links: [
      { label: 'GitHub', href: 'https://github.com/DaniAkash/agent-terminal' },
      {
        label: 'Contributing',
        href: 'https://github.com/DaniAkash/agent-terminal/blob/main/CONTRIBUTING.md',
      },
      {
        label: 'Report an issue',
        href: 'https://github.com/DaniAkash/agent-terminal/issues/new/choose',
      },
      {
        label: 'Product Hunt',
        href: 'https://www.producthunt.com/products/agent-terminal',
      },
    ],
  },
  {
    title: 'More',
    links: [
      { label: 'Privacy policy', href: '/privacy' },
      {
        label: 'MIT license',
        href: 'https://github.com/DaniAkash/agent-terminal/blob/main/LICENSE',
      },
      { label: 'Dani Akash on X', href: 'https://x.com/dani_akash_' },
    ],
  },
]
</script>
<footer class="border-line bg-surface-1 mt-24 border-t">
  <div
    class="mx-auto grid max-w-6xl gap-10 px-4 py-12 sm:px-6 md:grid-cols-[1.4fr_repeat(3,1fr)]"
  >
    <div class="max-w-xs">
      <a href="/" class="text-fg-1 flex items-center gap-2 font-semibold">
        <img src="/agent-terminal-icon.svg" alt="" width="24" height="24">
        Agent Terminal
      </a>
      <p class="text-fg-2 mt-3 text-sm">
        The open-source terminal for AI coding agents. Free under the MIT
        license.
      </p>
    </div>
    {#each columns as column}
      <div>
        <h2 class="text-ui-label text-fg-3 font-medium">{column.title}</h2>
        <ul class="mt-3 grid gap-2">
          {#each column.links as link}
            <li>
              <a
                href={link.href}
                rel={link.href.startsWith('http') ? 'noreferrer' : undefined}
                class="text-fg-2 hover:text-fg-1 text-sm transition-colors"
                >{link.label}</a
              >
            </li>
          {/each}
        </ul>
      </div>
    {/each}
  </div>
  <div class="border-line border-t">
    <p class="text-ui-label text-fg-3 mx-auto max-w-6xl px-4 py-5 sm:px-6">
      © 2026 Agent Terminal contributors
    </p>
  </div>
</footer>
