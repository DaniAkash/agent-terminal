<script lang="ts">
import { ArrowUpRight, DownloadSimple } from 'phosphor-svelte'
import { siApple, siLinux } from 'simple-icons'
import CopyCommand from '#lib/CopyCommand.svelte'
import {
  formatDate,
  formatSize,
  HOMEBREW_COMMAND,
  RELEASES_URL,
  SNAP_INSTALL_COMMAND,
} from '#lib/releases.ts'
import type { PageProps } from './$types'

let { data }: PageProps = $props()

const platforms = [
  {
    id: 'macos',
    os: 'macOS' as const,
    icon: siApple,
    status: 'Stable',
    note: 'macOS 13 or later. Signed and notarized.',
  },
  {
    id: 'linux',
    os: 'Linux' as const,
    icon: siLinux,
    status: 'Experimental',
    note: 'x86-64 only. Rendering, shell integration and shortcuts are still being tested.',
  },
]
</script>

<main class="mx-auto max-w-4xl px-4 pt-14 sm:px-6 md:pt-20">
  <h1 class="text-fg-1 text-4xl font-semibold tracking-tight md:text-5xl">
    Download Agent Terminal
  </h1>
  <p class="text-fg-2 mt-4 max-w-xl text-lg">
    {#if data.desktop}
      Version {data.desktop.version}, released
      {formatDate(data.desktop.publishedAt)}.
    {:else}
      The latest release, straight from GitHub.
    {/if}
    Free and MIT licensed.
  </p>

  <section aria-labelledby="homebrew" class="mt-10">
    <h2 id="homebrew" class="text-ui-label text-fg-3 font-medium">
      Homebrew on macOS
    </h2>
    <CopyCommand command={HOMEBREW_COMMAND} class="mt-2 max-w-xl" />
  </section>

  {#each platforms as platform}
    <section
      id={platform.id}
      aria-labelledby={`${platform.id}-title`}
      class="mt-12 scroll-mt-20"
    >
      <div class="flex flex-wrap items-center gap-3">
        <span class="text-fg-1 size-5 fill-current" aria-hidden="true"
          >{@html platform.icon.svg}</span
        >
        <h2
          id={`${platform.id}-title`}
          class="text-fg-1 text-2xl font-semibold"
        >
          {platform.os}
        </h2>
        <span
          class={`text-ui-caption rounded-full px-2 py-0.5 font-medium ${
            platform.status === 'Stable'
              ? 'bg-primary-soft text-primary'
              : 'border-line text-fg-2 border'
          }`}
          >{platform.status}</span
        >
      </div>
      <p class="text-fg-2 mt-2 text-sm">{platform.note}</p>
      <ul
        class="border-line bg-surface-1 mt-4 overflow-hidden rounded-lg border"
      >
        {#each data.options.filter(
          (option) => option.os === platform.os,
        ) as option, index}
          <li class={index > 0 ? 'border-line border-t' : ''}>
            <a
              href={option.url}
              class="hover:bg-hover flex items-center gap-4 px-5 py-4 transition-colors"
            >
              <span class="min-w-0 flex-1">
                <span class="text-fg-1 block font-medium">{option.label}</span>
                <span class="text-fg-2 block text-sm">
                  {option.detail}
                  {#if option.size}
                    , {formatSize(option.size)}
                  {/if}
                </span>
              </span>
              <span class="text-ui-label text-fg-3 hidden font-mono sm:block"
                >{option.file}</span
              >
              <DownloadSimple size={18} class="text-primary shrink-0" />
            </a>
          </li>
        {/each}
      </ul>
      {#if platform.id === 'linux'}
        <p class="text-fg-2 mt-4 text-sm">
          The snap is not in the Snap Store. Install the downloaded file with:
        </p>
        <CopyCommand command={SNAP_INSTALL_COMMAND} class="mt-2 max-w-xl" />
      {/if}
    </section>
  {/each}

  <section aria-labelledby="companion-title" class="mt-12">
    <h2 id="companion-title" class="text-fg-1 text-2xl font-semibold">
      Companion app
    </h2>
    <p class="text-fg-2 mt-2 max-w-2xl">
      The iOS and Android companion
      {#if data.companionVersion}
        (version {data.companionVersion})
      {/if}
      is in testing and coming to the App Store and Google Play. Its source is
      in the repository.
    </p>
    <a
      href="/docs/companion"
      class="text-primary mt-3 inline-flex items-center gap-1 text-sm font-medium hover:underline"
      >Read the companion guide</a
    >
  </section>

  <p class="text-fg-2 mt-12 text-sm">
    Looking for an older version?
    <a
      href={RELEASES_URL}
      rel="noreferrer"
      class="text-primary inline-flex items-center gap-0.5 hover:underline"
      >All releases on GitHub <ArrowUpRight size={13} /></a
    >
  </p>
</main>
