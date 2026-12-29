<script lang="ts">
import { DownloadSimple } from 'phosphor-svelte'
import { onMount } from 'svelte'
import { LATEST_DOWNLOAD } from './releases'

let href = $state('/downloads')
let label = $state('Download')

onMount(() => {
  const agent = navigator.userAgent
  if (/Macintosh|Mac OS X/.test(agent) && !/iPhone|iPad|iPod/.test(agent)) {
    label = 'Download for macOS'
    href = '/downloads#macos'
    const data = (
      navigator as Navigator & {
        userAgentData?: {
          getHighEntropyValues: (
            hints: string[],
          ) => Promise<{ architecture?: string }>
        }
      }
    ).userAgentData
    data
      ?.getHighEntropyValues(['architecture'])
      .then(({ architecture }) => {
        // Safari exposes no architecture, so only a known one skips the downloads page.
        if (architecture === 'arm')
          href = `${LATEST_DOWNLOAD}/agent-terminal-aarch64.dmg`
        if (architecture === 'x86')
          href = `${LATEST_DOWNLOAD}/agent-terminal-x64.dmg`
      })
      .catch(() => {})
  } else if (/Linux/.test(agent) && !/Android/.test(agent)) {
    label = 'Download for Linux'
    href = '/downloads#linux'
  }
})
</script>
<a
  {href}
  class="bg-primary text-primary-foreground inline-flex h-10 items-center justify-center gap-2 rounded-md px-4 text-sm font-medium whitespace-nowrap transition-[filter,transform] hover:brightness-110 active:translate-y-px"
>
  <DownloadSimple size={16} weight="bold" />
  {label}
</a>
