<script lang="ts">
import ampLogo from '@lobehub/icons-static-svg/icons/amp-color.svg'
import claudeLogo from '@lobehub/icons-static-svg/icons/claudecode-color.svg'
import codexLogo from '@lobehub/icons-static-svg/icons/codex-color.svg'
import kiloLogo from '@lobehub/icons-static-svg/icons/kilocode.svg'
import kimiLogo from '@lobehub/icons-static-svg/icons/kimi-color.svg'
import mastraLogo from '@lobehub/icons-static-svg/icons/mastra.svg'
import opencodeLogo from '@lobehub/icons-static-svg/icons/opencode.svg'
import {
  ArrowRight,
  ArrowsClockwise,
  BellRinging,
  Gauge,
  Plug,
  Eye,
  Shapes,
  ShieldCheck,
  SquaresFour,
} from 'phosphor-svelte'
import { siGithub } from 'simple-icons'
import CopyCommand from '#lib/CopyCommand.svelte'
import DownloadButton from '#lib/DownloadButton.svelte'
import ThemedImage from '#lib/ThemedImage.svelte'
import { HOMEBREW_COMMAND } from '#lib/releases.ts'

const agents = [
  { name: 'Claude Code', logo: claudeLogo, mono: false },
  { name: 'Codex', logo: codexLogo, mono: false },
  { name: 'opencode', logo: opencodeLogo, mono: true },
  { name: 'Amp', logo: ampLogo, mono: false },
  { name: 'Kimi Code', logo: kimiLogo, mono: false },
  { name: 'Kilo Code', logo: kiloLogo, mono: true },
  { name: 'Mastra', logo: mastraLogo, mono: true },
]

const companionFacts = [
  {
    icon: ShieldCheck,
    title: 'Only phones you approve',
    body: 'A new phone stays out until you say yes on the desktop.',
  },
  {
    icon: Eye,
    title: 'See what your phone is watching',
    body: 'The sidebar marks the tab a paired phone has open, so you know which session is being followed.',
  },
  {
    icon: BellRinging,
    title: 'A buzz only when you missed it',
    body: 'Your phone speaks up when an agent needs you and you did not answer at your desk.',
  },
]

const faqs = [
  {
    q: 'How is it different from tmux?',
    a: 'Agent Terminal is a desktop app with tabs grouped into projects and the status of every agent in the sidebar. It has no split panes, and sessions end when the app quits. Agent tabs come back running their agent when you reopen the app.',
  },
  {
    q: 'Which coding agents work with it?',
    a: 'Claude Code, Codex CLI, opencode, Amp, Kimi Code, Kilo Code and Mastra all show live status. Any other agent can add support on its own, and other tabs show the logo of the program they run.',
    link: { href: '/agents', label: 'See all agents' },
  },
  {
    q: 'Does it replace my shell?',
    a: 'No. Every tab runs your own shell. Zsh is the daily driver; Bash and Fish are lightly tested.',
  },
  {
    q: 'Which platforms are supported?',
    a: 'macOS 13 or later on Apple Silicon and Intel is stable. Linux x86-64 builds (AppImage, .deb, .rpm and .snap) are experimental. Windows is untested.',
    link: { href: '/downloads', label: 'All downloads' },
  },
  {
    q: 'Does anything leave my machine?',
    a: 'There are no accounts, servers or analytics. If you turn on phone notifications, their text travels through Expo and Apple or Google push. Terminal output never leaves your network.',
    link: { href: '/privacy', label: 'Privacy policy' },
  },
  {
    q: 'Is it free?',
    a: 'Yes. Agent Terminal is MIT licensed. Each agent and its provider bill you separately.',
  },
]
</script>

<main>
  <section class="mx-auto max-w-6xl px-4 pt-14 sm:px-6 md:pt-20">
    <div class="max-w-3xl">
      <p class="text-ui-label text-primary font-medium">
        Free and open source, for macOS and Linux
      </p>
      <h1
        class="text-fg-1 mt-4 text-4xl leading-[1.08] font-semibold tracking-tight text-balance sm:text-5xl md:text-[56px]"
      >
        The open-source terminal for AI coding agents
      </h1>
      <p class="text-fg-2 mt-5 max-w-xl text-lg leading-relaxed text-pretty">
        Run Claude Code, Codex and other agents in project tabs, and see at a
        glance which ones are working and which need you.
      </p>
      <div class="mt-8 flex flex-col gap-3 sm:flex-row sm:items-center">
        <DownloadButton />
        <CopyCommand command={HOMEBREW_COMMAND} class="sm:max-w-md sm:flex-1" />
      </div>
    </div>
    <div
      class="border-line bg-surface-1 shadow-dialog mt-12 overflow-hidden rounded-lg border md:mt-16"
    >
      <ThemedImage
        light="/screenshots/hero-light.webp"
        dark="/screenshots/hero-dark.webp"
        alt="Agent Terminal with five projects in the sidebar, each tab marked with the logo of what it runs, and Claude Code reporting the error handling and tests it added to a checkout page"
        width={2400}
        height={1538}
        priority
      />
    </div>
  </section>

  <section
    aria-label="Supported agents"
    class="mx-auto max-w-6xl px-4 pt-16 sm:px-6"
  >
    <ul
      class="text-fg-2 flex flex-wrap items-center justify-center gap-x-8 gap-y-5 text-sm"
    >
      {#each agents as agent}
        <li class="flex items-center gap-2">
          <img
            src={agent.logo}
            alt=""
            width="20"
            height="20"
            class={agent.mono ? 'dark:invert' : ''}
          >
          {agent.name}
        </li>
      {/each}
    </ul>
  </section>

  <section
    id="features"
    class="mx-auto max-w-6xl scroll-mt-20 px-4 pt-24 sm:px-6"
  >
    <h2
      class="text-fg-1 max-w-2xl text-3xl font-semibold tracking-tight text-balance md:text-4xl"
    >
      Built for running several agents at once
    </h2>
    <div class="mt-10 grid gap-4 md:grid-cols-3">
      <article
        class="border-line bg-surface-1 flex flex-col overflow-hidden rounded-lg border md:col-span-2"
      >
        <div class="p-6 md:p-8">
          <h3 class="text-fg-1 text-lg font-semibold">
            Know which agent needs you
          </h3>
          <p class="text-fg-2 mt-2 max-w-lg">
            Every tab shows whether its agent is working, waiting for you, done
            or failed, so you stop clicking through tabs to check.
          </p>
          <a
            href="/docs/agents"
            class="text-primary mt-4 inline-flex items-center gap-1 text-sm font-medium hover:underline"
            >Learn more<span class="sr-only"> about agent status</span>
            <ArrowRight size={14} aria-hidden="true" /></a
          >
        </div>
        <div class="border-line mt-auto border-t">
          <ThemedImage
            light="/screenshots/sidebar-light.webp"
            dark="/screenshots/sidebar-dark.webp"
            alt="The sidebar with Claude Code tabs that are working, waiting for an answer and done, next to tabs marked with program logos, and the waiting tab's question open"
            width={1200}
            height={677}
          />
        </div>
      </article>

      <article class="border-line bg-primary-soft rounded-lg border p-6 md:p-8">
        <ArrowsClockwise size={24} class="text-primary" />
        <h3 class="text-fg-1 mt-4 text-lg font-semibold">
          Tabs come back running
        </h3>
        <p class="text-fg-2 mt-2">
          Quit, crash or reboot, and pick up where you left off. Claude Code,
          Codex, Kimi Code and Kilo Code tabs reopen in the same folder with the
          conversation loaded.
        </p>
        <a
          href="/docs/terminal-resume"
          class="text-primary mt-4 inline-flex items-center gap-1 text-sm font-medium hover:underline"
          >Learn more<span class="sr-only"> about tabs that come back</span>
          <ArrowRight size={14} aria-hidden="true" /></a
        >
      </article>

      <article class="border-line bg-surface-1 rounded-lg border p-6 md:p-8">
        <SquaresFour size={24} class="text-fg-2" />
        <h3 class="text-fg-1 mt-4 text-lg font-semibold">
          Projects that keep up
        </h3>
        <p class="text-fg-2 mt-2">
          Keep each repo's tabs together, and move a tab to another project
          without stopping the agent in it.
          <kbd
            class="border-line bg-surface-0 text-ui-label rounded-xs border px-1 font-mono"
            >⌘P</kbd
          >
          jumps to any recent tab.
        </p>
        <a
          href="/docs/projects-and-tabs"
          class="text-primary mt-4 inline-flex items-center gap-1 text-sm font-medium hover:underline"
          >Learn more<span class="sr-only"> about projects and tabs</span>
          <ArrowRight size={14} aria-hidden="true" /></a
        >
      </article>

      <article class="border-line bg-surface-1 rounded-lg border p-6 md:p-8">
        <Gauge size={24} class="text-fg-2" />
        <h3 class="text-fg-1 mt-4 text-lg font-semibold">
          Usage limits, in view
        </h3>
        <p class="text-fg-2 mt-2">
          See how much of each provider's session and weekly allowance is left,
          and when it resets, so you can plan around a limit before you hit it.
        </p>
        <a
          href="/docs/agent-usage"
          class="text-primary mt-4 inline-flex items-center gap-1 text-sm font-medium hover:underline"
          >Learn more<span class="sr-only"> about usage limits</span>
          <ArrowRight size={14} aria-hidden="true" /></a
        >
      </article>

      <article class="border-line bg-surface-1 rounded-lg border p-6 md:p-8">
        <Plug size={24} class="text-fg-2" />
        <h3 class="text-fg-1 mt-4 text-lg font-semibold">
          Know when the dev server is up
        </h3>
        <p class="text-fg-2 mt-2">
          The status bar follows the tab you are on: its process, listening
          ports, git branch and pull request.
        </p>
        <a
          href="/docs/status-bar"
          class="text-primary mt-4 inline-flex items-center gap-1 text-sm font-medium hover:underline"
          >Learn more<span class="sr-only"> about the status bar</span>
          <ArrowRight size={14} aria-hidden="true" /></a
        >
      </article>

      <article
        class="border-line bg-surface-1 grid overflow-hidden rounded-lg border md:col-span-3 md:grid-cols-[1fr_1.4fr]"
      >
        <div class="flex flex-col justify-center p-6 md:p-8">
          <Shapes size={24} class="text-fg-2" />
          <h3 class="text-fg-1 mt-4 text-lg font-semibold">
            See what every tab is running
          </h3>
          <p class="text-fg-2 mt-2 max-w-lg">
            Every tab shows the logo of the program running in it, from Neovim
            and tmux to your dev server, so you can pick out the right one at a
            glance. More than a hundred programs have their own icon.
          </p>
          <p class="text-fg-2 mt-2 max-w-lg">
            Hover a tab to see the other tools it is running, including the ones
            your agent started.
          </p>
          <a
            href="/docs/program-icons"
            class="text-primary mt-4 inline-flex items-center gap-1 text-sm font-medium hover:underline"
            >Learn more<span class="sr-only"> about program icons</span>
            <ArrowRight size={14} aria-hidden="true" /></a
          >
        </div>
        <div
          class="border-line flex items-center border-t md:border-t-0 md:border-l"
        >
          <ThemedImage
            light="/screenshots/program-icons-hover-light.webp"
            dark="/screenshots/program-icons-hover-dark.webp"
            alt="A Claude Code tab on hover, showing the Vite, esbuild and Bun logos before its full-permissions badge, with its card open listing the session name, usage left this week and the programs it is running"
            width={1220}
            height={620}
          />
        </div>
      </article>
    </div>
  </section>

  <section
    id="companion"
    class="mx-auto max-w-6xl scroll-mt-20 px-4 pt-28 sm:px-6"
  >
    <div class="grid items-center gap-12 md:grid-cols-[1fr_1.1fr]">
      <div>
        <p class="text-ui-label text-primary font-medium">Companion app</p>
        <h2
          class="text-fg-1 mt-3 text-3xl font-semibold tracking-tight text-balance md:text-4xl"
        >
          Follow your agents from your phone
        </h2>
        <p class="text-fg-2 mt-4 max-w-md">
          Step away from your desk and keep your agents moving. Watch any tab
          live on iOS or Android, answer a question, and type into the terminal
          from wherever you are.
        </p>
        <dl class="mt-8 grid gap-6">
          {#each companionFacts as fact}
            <div class="grid grid-cols-[auto_1fr] gap-x-3">
              <fact.icon size={20} class="text-fg-2 mt-0.5" />
              <dt class="text-fg-1 font-medium">{fact.title}</dt>
              <dd class="text-fg-2 col-start-2 mt-1 text-sm">{fact.body}</dd>
            </div>
          {/each}
        </dl>
        <p class="text-fg-3 mt-8 text-sm">
          In testing now, coming to the App Store and Google Play.
          <a href="/docs/companion" class="text-primary hover:underline"
            >Read the companion guide</a
          >.
        </p>
      </div>
      <div
        class="mx-auto flex w-full max-w-md items-end justify-center gap-4 sm:gap-8 md:max-w-none"
      >
        <div class="w-1/2 min-w-0 drop-shadow-xl">
          <ThemedImage
            light="/screenshots/companion-ios-claude-light.webp"
            dark="/screenshots/companion-ios-claude-dark.webp"
            alt="The Agent Terminal companion on an iPhone, following a Claude Code tab as it adds and runs a test for a checkout page"
            width={1000}
            height={2044}
          />
        </div>
        <div class="w-[48.4%] min-w-0 drop-shadow-xl">
          <ThemedImage
            light="/screenshots/companion-android-sessions-light.webp"
            dark="/screenshots/companion-android-sessions-dark.webp"
            alt="The Agent Terminal companion on a Pixel, listing projects and tabs with the Claude Code, npm, Neovim, Go, Vim, tmux, Git, Codex, FFmpeg and Python logos"
            width={1000}
            height={2112}
          />
        </div>
      </div>
    </div>
  </section>

  <section class="border-line bg-surface-1 mt-28 border-y">
    <div
      class="mx-auto grid max-w-6xl gap-10 px-4 py-16 sm:px-6 md:grid-cols-2"
    >
      <div>
        <h2 class="text-fg-1 text-3xl font-semibold tracking-tight">
          Open source, open to every agent
        </h2>
        <a
          href="https://github.com/DaniAkash/agent-terminal"
          rel="noreferrer"
          class="border-line bg-surface-0 text-fg-1 hover:bg-hover mt-6 inline-flex h-10 items-center gap-2 rounded-md border px-4 text-sm font-medium transition-colors"
        >
          <span class="size-4 fill-current" aria-hidden="true"
            >{@html siGithub.svg}</span
          >
          View on GitHub
        </a>
      </div>
      <div class="text-fg-2 grid gap-5">
        <p>
          Agent Terminal is MIT licensed and developed in public. Read the code,
          file an issue, or send a pull request.
        </p>
        <p>
          Any agent can add live status on its own, without waiting for a
          release of Agent Terminal.
          <a href="/docs/agents" class="text-primary hover:underline"
            >See how agent support works</a
          >.
        </p>
      </div>
    </div>
  </section>

  <section aria-labelledby="faq" class="mx-auto max-w-6xl px-4 pt-24 sm:px-6">
    <div class="grid gap-10 md:grid-cols-[1fr_2fr]">
      <h2 id="faq" class="text-fg-1 text-3xl font-semibold tracking-tight">
        Questions
      </h2>
      <div class="divide-line border-line divide-y border-y">
        {#each faqs as faq}
          <details class="group py-4">
            <summary
              class="text-fg-1 flex cursor-pointer list-none items-center justify-between gap-4 font-medium [&::-webkit-details-marker]:hidden"
            >
              {faq.q}
              <span
                class="text-fg-3 text-xl leading-none transition-transform group-open:rotate-45"
                aria-hidden="true"
                >+</span
              >
            </summary>
            <p class="text-fg-2 mt-3 max-w-2xl">
              {faq.a}
              {#if faq.link}
                <a href={faq.link.href} class="text-primary hover:underline"
                  >{faq.link.label}</a
                >.
              {/if}
            </p>
          </details>
        {/each}
      </div>
    </div>
  </section>

  <section class="mx-auto max-w-6xl px-4 pt-24 text-center sm:px-6">
    <h2 class="text-fg-1 text-3xl font-semibold tracking-tight">
      Bring it to your next agent session
    </h2>
    <div
      class="mt-6 flex flex-col items-center justify-center gap-3 sm:flex-row"
    >
      <DownloadButton />
      <a
        href="/docs/getting-started"
        class="text-fg-1 hover:bg-hover inline-flex h-10 items-center rounded-md px-4 text-sm font-medium"
        >Read the getting started guide</a
      >
    </div>
  </section>
</main>
