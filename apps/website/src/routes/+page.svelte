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
    title: 'You approve every phone',
    body: 'A new phone shows a six digit code. Pairing finishes only when you approve the same code on the desktop.',
  },
  {
    icon: Eye,
    title: 'See which tab it has open',
    body: 'The desktop shows the tab a paired phone is on, and whether that phone is online or idle.',
  },
  {
    icon: BellRinging,
    title: 'Only the alerts you missed',
    body: 'If an agent needs you and you do not open that tab within the wait, three minutes by default, your phone gets the notification.',
  },
]

const faqs = [
  {
    q: 'Is it a terminal multiplexer like tmux?',
    a: 'No. Agent Terminal is a desktop terminal with tabs grouped into projects. It has no split panes, and sessions end when the app quits. Terminal resume starts a recorded agent again when you reopen its tab.',
  },
  {
    q: 'Which coding agents work with it?',
    a: 'Claude Code, Codex CLI, opencode, Amp and Kimi Code report their own state. Kilo Code and Mastra connect through hooks. Any other program that emits OSC 7501 gets a live badge as well.',
    link: { href: '/agents', label: 'See all agents' },
  },
  {
    q: 'Does it replace my shell?',
    a: 'No. Every tab runs your own shell. Zsh is the daily driver; Bash and Fish are lightly tested.',
  },
  {
    q: 'Which platforms are supported?',
    a: 'macOS 13 or later on Apple Silicon and Intel is stable. Linux x86-64 builds (AppImage, .deb and .rpm) are experimental. Windows is untested.',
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
        light="/screenshots/desktop-light.webp"
        dark="/screenshots/desktop-dark.webp"
        alt="Agent Terminal with three projects in the sidebar, agent tabs showing running, waiting and done states, and the status bar along the bottom"
        width={2400}
        height={1500}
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
            or failed. Agents report this themselves over OSC 7501, so any
            program that speaks it gets a live badge.
          </p>
        </div>
        <div class="border-line mt-auto border-t">
          <ThemedImage
            light="/screenshots/sidebar-light.webp"
            dark="/screenshots/sidebar-dark.webp"
            alt="Sidebar rows for agent tabs, each with a running, waiting or done badge"
            width={1200}
            height={720}
          />
        </div>
      </article>

      <article class="border-line bg-primary-soft rounded-lg border p-6 md:p-8">
        <ArrowsClockwise size={24} class="text-primary" />
        <h3 class="text-fg-1 mt-4 text-lg font-semibold">
          Tabs come back running
        </h3>
        <p class="text-fg-2 mt-2">
          Quit, crash or restart your Mac. A tab that was running Claude Code,
          Codex, Kimi Code or Kilo Code reopens that agent in the same directory
          with its conversation loaded.
        </p>
        <a
          href="/docs/terminal-resume"
          class="text-primary mt-4 inline-flex items-center gap-1 text-sm font-medium hover:underline"
          >How resume works <ArrowRight size={14} /></a
        >
      </article>

      <article class="border-line bg-surface-1 rounded-lg border p-6 md:p-8">
        <SquaresFour size={24} class="text-fg-2" />
        <h3 class="text-fg-1 mt-4 text-lg font-semibold">
          Projects that keep up
        </h3>
        <p class="text-fg-2 mt-2">
          Group tabs by project. Drag a tab or a whole project to reorder, or
          move a tab to another project from its menu.
          <kbd
            class="border-line bg-surface-0 text-ui-label rounded-xs border px-1 font-mono"
            >⌘P</kbd
          >
          jumps to any recent tab.
        </p>
      </article>

      <article class="border-line bg-surface-1 rounded-lg border p-6 md:p-8">
        <Gauge size={24} class="text-fg-2" />
        <h3 class="text-fg-1 mt-4 text-lg font-semibold">
          Usage limits, in view
        </h3>
        <p class="text-fg-2 mt-2">
          Turn on the providers you use to see how much of your session and
          weekly allowance is left, and when each one resets.
        </p>
      </article>

      <article class="border-line bg-surface-1 rounded-lg border p-6 md:p-8">
        <Plug size={24} class="text-fg-2" />
        <h3 class="text-fg-1 mt-4 text-lg font-semibold">
          Ports, branch and process
        </h3>
        <p class="text-fg-2 mt-2">
          The status bar follows the focused tab: process, memory, listening
          ports, git branch and working directory.
        </p>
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
          Pair the iOS or Android app with your desktop to watch tabs and type
          into them over Wi-Fi, or over Tailscale when you are away from your
          desk.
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
      <div class="grid grid-cols-2 gap-4 sm:gap-6">
        <div
          class="border-line shadow-popover overflow-hidden rounded-lg border"
        >
          <ThemedImage
            light="/screenshots/companion-projects-light.webp"
            dark="/screenshots/companion-projects-dark.webp"
            alt="The companion app listing projects and agent tabs with their states"
            width={600}
            height={1045}
          />
        </div>
        <div
          class="border-line shadow-popover mt-10 overflow-hidden rounded-lg border"
        >
          <ThemedImage
            light="/screenshots/companion-terminal-light.webp"
            dark="/screenshots/companion-terminal-dark.webp"
            alt="An agent tab open on the phone, showing the live terminal"
            width={600}
            height={776}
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
          Open source, with an open protocol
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
          Agents report their state with OSC 7501, an escape sequence printed on
          the terminal stream they already write to. Agent Terminal installs
          nothing for them, and support does not wait on a list.
          <a href="/docs/agents" class="text-primary hover:underline"
            >How agent detection works</a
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
