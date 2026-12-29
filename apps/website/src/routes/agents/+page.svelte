<script lang="ts">
import amp from '@lobehub/icons-static-svg/icons/amp-color.svg'
import antigravity from '@lobehub/icons-static-svg/icons/antigravity-color.svg'
import claude from '@lobehub/icons-static-svg/icons/claudecode-color.svg'
import codex from '@lobehub/icons-static-svg/icons/codex-color.svg'
import cursor from '@lobehub/icons-static-svg/icons/cursor.svg'
import copilot from '@lobehub/icons-static-svg/icons/githubcopilot.svg'
import goose from '@lobehub/icons-static-svg/icons/goose.svg'
import kilo from '@lobehub/icons-static-svg/icons/kilocode.svg'
import kimi from '@lobehub/icons-static-svg/icons/kimi-color.svg'
import mastra from '@lobehub/icons-static-svg/icons/mastra.svg'
import minimax from '@lobehub/icons-static-svg/icons/minimax-color.svg'
import mistral from '@lobehub/icons-static-svg/icons/mistral-color.svg'
import openclaw from '@lobehub/icons-static-svg/icons/openclaw-color.svg'
import opencode from '@lobehub/icons-static-svg/icons/opencode.svg'
import qoder from '@lobehub/icons-static-svg/icons/qoder-color.svg'
import qwen from '@lobehub/icons-static-svg/icons/qwen-color.svg'
import { ArrowUpRight } from 'phosphor-svelte'

type Agent = {
  name: string
  logo: string
  mono?: boolean
  command: string
  state: 'reports' | 'hooks'
  resumes: boolean
  url: string
}

const agents: Agent[] = [
  {
    name: 'Claude Code',
    logo: claude,
    command: 'claude',
    state: 'reports',
    resumes: true,
    url: 'https://code.claude.com/docs/en/quickstart',
  },
  {
    name: 'Codex CLI',
    logo: codex,
    command: 'codex',
    state: 'reports',
    resumes: true,
    url: 'https://developers.openai.com/codex/cli',
  },
  {
    name: 'opencode',
    logo: opencode,
    mono: true,
    command: 'opencode',
    state: 'reports',
    resumes: false,
    url: 'https://opencode.ai/docs/',
  },
  {
    name: 'Amp',
    logo: amp,
    command: 'amp',
    state: 'reports',
    resumes: false,
    url: 'https://ampcode.com/manual',
  },
  {
    name: 'Kimi Code',
    logo: kimi,
    command: 'kimi',
    state: 'reports',
    resumes: true,
    url: 'https://www.kimi.com/en/help/kimi-code/code-docs-index',
  },
  {
    name: 'Kilo Code',
    logo: kilo,
    mono: true,
    command: 'kilo',
    state: 'hooks',
    resumes: true,
    url: 'https://kilo.ai/docs/code-with-ai/platforms/cli',
  },
  {
    name: 'Mastra',
    logo: mastra,
    mono: true,
    command: 'mastracode',
    state: 'hooks',
    resumes: false,
    url: 'https://mastra.ai/docs',
  },
]

const reporting = [
  { name: 'Qwen Code', logo: qwen },
  { name: 'goose', logo: goose, mono: true },
  { name: 'Antigravity CLI', logo: antigravity },
  { name: 'Mistral Vibe', logo: mistral },
  { name: 'OpenClaw', logo: openclaw },
  { name: 'MiniMax Code', logo: minimax },
  { name: 'Qoder CLI', logo: qoder },
  { name: 'Crush' },
  { name: 'Pi' },
  { name: 'Docker Agent' },
  { name: 'Factory Droid' },
]

const planned = [
  { name: 'Cursor', logo: cursor },
  { name: 'GitHub Copilot CLI', logo: copilot },
]
</script>

<main class="mx-auto max-w-5xl px-4 pt-14 sm:px-6 md:pt-20">
  <h1 class="text-fg-1 text-4xl font-semibold tracking-tight md:text-5xl">
    Agents
  </h1>
  <p class="text-fg-2 mt-4 max-w-2xl text-lg">
    Install an agent the usual way and run it in a tab. Agent Terminal shows its
    state in the sidebar and status bar, and can bring the tab back after a
    restart.
  </p>

  <div class="border-line mt-10 overflow-x-auto rounded-lg border">
    <table class="w-full min-w-[640px] text-left text-sm">
      <caption class="sr-only">
        Agents with built-in support
      </caption>
      <thead class="bg-surface-1 text-ui-label text-fg-3">
        <tr>
          <th scope="col" class="px-4 py-3 font-medium">Agent</th>
          <th scope="col" class="px-4 py-3 font-medium">Command</th>
          <th scope="col" class="px-4 py-3 font-medium">How state arrives</th>
          <th scope="col" class="px-4 py-3 font-medium">After a restart</th>
        </tr>
      </thead>
      <tbody class="divide-line divide-y">
        {#each agents as agent}
          <tr>
            <th scope="row" class="text-fg-1 px-4 py-3 font-medium">
              <a
                href={agent.url}
                rel="noreferrer"
                class="inline-flex items-center gap-2.5 hover:underline"
              >
                <img
                  src={agent.logo}
                  alt=""
                  width="20"
                  height="20"
                  class={agent.mono ? 'dark:invert' : ''}
                >
                {agent.name}
                <ArrowUpRight size={12} class="text-fg-3" />
              </a>
            </th>
            <td class="text-ui-label text-fg-2 px-4 py-3 font-mono">
              {agent.command}
            </td>
            <td class="text-fg-2 px-4 py-3">
              {#if agent.state === 'reports'}
                Reports its own state
              {:else}
                Hook in its config <span class="text-fg-3">(experimental)</span>
              {/if}
            </td>
            <td class="text-fg-2 px-4 py-3">
              {agent.resumes ? 'Reopens the conversation' : 'Plain shell'}
            </td>
          </tr>
        {/each}
      </tbody>
    </table>
  </div>
  <p class="text-fg-3 mt-3 text-sm">
    Agents that report their own state need nothing installed. For Kilo Code and
    Mastra, Agent Terminal adds a small hook to the agent's config.
    <a href="/docs/terminal-resume" class="text-primary hover:underline"
      >What comes back after a restart</a
    >.
  </p>

  <section class="mt-20 grid gap-10 md:grid-cols-[1fr_1.4fr]">
    <div>
      <h2 class="text-fg-1 text-2xl font-semibold tracking-tight">
        Any program that reports OSC 7501
      </h2>
      <p class="text-fg-2 mt-3">
        The list above adds polish: the agent's real name, its full-permissions
        flag, and how to resume it. A live badge, sidebar preview and
        notifications work for any program that prints OSC 7501, including
        these.
      </p>
    </div>
    <ul class="flex flex-wrap content-start gap-2">
      {#each reporting as agent}
        <li
          class="border-line bg-surface-1 text-fg-1 inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-sm"
        >
          {#if agent.logo}
            <img
              src={agent.logo}
              alt=""
              width="16"
              height="16"
              class={agent.mono ? 'dark:invert' : ''}
            >
          {/if}
          {agent.name}
        </li>
      {/each}
    </ul>
  </section>

  <section class="border-line bg-surface-1 mt-20 rounded-lg border p-6 md:p-10">
    <h2 class="text-fg-1 text-2xl font-semibold tracking-tight">
      Missing your agent?
    </h2>
    <p class="text-fg-2 mt-3 max-w-2xl">
      Planned next:
      {#each planned as agent, index}
        <span
          class="text-fg-1 inline-flex items-center gap-1.5 align-middle font-medium"
          ><img
            src={agent.logo}
            alt=""
            width="16"
            height="16"
            class="dark:invert"
          >{agent.name}</span
        >{index < planned.length - 1 ? ' and ' : '.'}
      {/each}
      Ask for another, or add one: the contributing guide covers agent profiles
      and the OSC 7501 report.
    </p>
    <div class="mt-6 flex flex-wrap gap-3">
      <a
        href="https://github.com/DaniAkash/agent-terminal/issues/new"
        rel="noreferrer"
        class="bg-primary text-primary-foreground inline-flex h-10 items-center rounded-md px-4 text-sm font-medium hover:brightness-110"
        >Request an agent</a
      >
      <a
        href="https://github.com/DaniAkash/agent-terminal/blob/main/CONTRIBUTING.md"
        rel="noreferrer"
        class="border-line bg-surface-0 text-fg-1 hover:bg-hover inline-flex h-10 items-center rounded-md border px-4 text-sm font-medium"
        >Contributing guide</a
      >
    </div>
  </section>
</main>
