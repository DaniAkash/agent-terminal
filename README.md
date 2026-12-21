<div align="center">
  <img src="./docs/assets/readme-header.jpg" alt="Agent Terminal" />

  # Agent Terminal

  **A terminal workspace built around AI coding agents.**

  [![Release](https://img.shields.io/github/v/release/DaniAkash/agent-terminal?include_prereleases&label=release&color=58a6ff&style=flat-square)](https://github.com/DaniAkash/agent-terminal/releases)
  [![License](https://img.shields.io/badge/license-MIT-8b949e?style=flat-square)](./LICENSE)
  [![Stars](https://img.shields.io/github/stars/DaniAkash/agent-terminal?style=flat-square&color=d29922)](https://github.com/DaniAkash/agent-terminal/stargazers)

  [![macOS](https://img.shields.io/badge/macOS-stable-3fb950?style=flat-square&logo=apple&logoColor=white)](#status)
  [![Linux](https://img.shields.io/badge/Linux-experimental-d29922?style=flat-square&logo=linux&logoColor=white)](#status)
  [![Shells](https://img.shields.io/badge/shell-zsh%20%7C%20bash%20%7C%20fish-8b949e?style=flat-square&logo=gnubash&logoColor=white)](#status)
  [![OpenSSF Scorecard](https://img.shields.io/ossf-scorecard/github.com/DaniAkash/agent-terminal?label=OpenSSF%20Scorecard&style=flat-square)](https://scorecard.dev/viewer/?uri=github.com/DaniAkash/agent-terminal)
</div>

<p align="center">
  <a href="https://github.com/DaniAkash/agent-terminal/releases/latest/download/agent-terminal-aarch64.dmg"><img src="https://img.shields.io/badge/Download_for-Apple%20Silicon-000?style=for-the-badge&logo=apple&logoColor=white" alt="Download for Apple Silicon"></a>
  &nbsp;
  <a href="https://github.com/DaniAkash/agent-terminal/releases/latest/download/agent-terminal-amd64.AppImage"><img src="https://img.shields.io/badge/Download_for-Linux-333?style=for-the-badge&logo=linux&logoColor=FCC624" alt="Download for Linux"></a>
</p>

<p align="center">
  <em>or install via Homebrew:</em><br/>
  <code>brew install --cask daniakash/tap/agent-terminal</code>
</p>

<p align="center">
  <sub>Also available: <a href="https://github.com/DaniAkash/agent-terminal/releases/latest/download/agent-terminal-x64.dmg">Intel Mac</a>, and Linux <a href="https://github.com/DaniAkash/agent-terminal/releases/latest/download/agent-terminal-amd64.deb"><code>.deb</code></a> and <a href="https://github.com/DaniAkash/agent-terminal/releases/latest/download/agent-terminal-x86_64.rpm"><code>.rpm</code></a> packages.</sub>
</p>

<p align="center">
  <a href="https://www.producthunt.com/products/agent-terminal?embed=true&utm_source=badge-featured&utm_medium=badge&utm_campaign=badge-agent-terminal" target="_blank"><img src="https://api.producthunt.com/widgets/embed-image/v1/featured.svg?post_id=1136595&theme=light&t=1777623264721" alt="Agent terminal - One terminal. Every agent. Total clarity. | Product Hunt" width="250" height="54" /></a>
</p>

---

## Status

> ✅ **Stable on macOS + Zsh.** Daily-driven, safe to install, and used every day. See the platform matrix below for other shells and operating systems.

## Why this exists

If you live in a terminal alongside [Claude Code](https://claude.ai/code), [Codex](https://github.com/openai/codex), or other AI coding agents, you've probably noticed normal terminals weren't designed for the way you work now: **multiple agents, multiple projects, multiple long-lived sessions, all needing context at a glance**.

Agent Terminal is a terminal that knows the difference between a shell and an agent. It groups your tabs by project, recognises when an agent is running, and surfaces what's happening — the model in use, what's listening on which port, the git branch, your cwd — without you switching windows or running `ps`.

![Agent Terminal screenshot](./docs/assets/screenshot.png)

---

## What you actually get

### Projects and tabs that survive
Group tabs under projects (`my-app`, `notes`, `infra`). Switch projects without losing your place — every tab remembers its working directory and reopens there.

### Tabs come back to what they were running

Close the app, lose power, or kill it outright, and the next launch is not a row of empty shells. A tab that was running an agent comes back running that agent, in the directory it was in, with the conversation it was in reloaded.

Restoration is lazy. A tab comes back the first time you open it, which is the same moment its pane would have been created anyway, so relaunching after a crash with ten agent tabs does not start ten agents at once. An agent tab that should not wait to be noticed can come back with the app instead: **Restore at launch** in its context menu.

It is on by default and can be turned off for a project from the project's context menu. Starting a program unattended is a real action, so it has to be refusable. A tab that cannot come back comes back as a plain shell and says why in a dim line, because a resume that silently does not happen reads as a bug in the resume.

What a tab was running is written down whatever it was. Whether it may be started again is a separate question, and today only a recognised coding agent may: one whose way of asking for its last conversation is in the last column of the table in [Supported agents](#supported-agents). Every other recorded program, a development server, a watcher, an `ssh` session, is kept and named but never started. Its pane comes back as a plain shell in the directory it was in, and the dim line names the program it was. Two tabs that were in the same conversation leave exactly one of them resuming, because handing both the same conversation is worse than not resuming one.

**What a restored tab is, and is not.** Each of these is a decision, not a gap waiting to be filled:

- **A flag that skips the agent's permission prompts comes back with it.** A tab started with `--dangerously-skip-permissions`, or whatever its agent calls the same thing, comes back still skipping them, and nothing asks you again. This is the most surprising thing the feature does. If a project should never be resumed with its guardrails already down, turn restoring off for that project.
- **A command line is written down only for an agent.** Every other program is recorded by name alone. `projects.json` is plaintext on disk and an arbitrary command line can carry a bearer token or a database URL, so nothing records one for a program that could not be started again anyway.
- **Terminal output is not restored.** A restored tab is a running program in the right directory, not the screen as you left it. Nothing writes scrollback to disk, so there is no earlier output to bring back.
- **Resume is not continue.** The agent reloads its conversation and waits at a prompt. The turn that was interrupted is not picked up, so a question it was halfway through answering comes back unanswered.
- **fish tabs do not resume.** Only zsh and bash carry the clause that starts a recorded program. A fish tab comes back as a plain shell in its last directory.
- **When a restored program exits, the tab is a plain shell.** Quitting the agent leaves you in the shell it was started from, exactly as it would have if you had started it yourself. It is not launched again.
- **A kept flag can bring the word after it along.** A recipe knows which flags its agent has, not which of them take a value, so a plain word following a flag that takes none is read as that flag's value. A tab started with `claude --verbose fix the bug` comes back with a stray `fix` rather than with the prompt you typed.

### Agent Usage limits

Open **Agent Usage limits** in the status bar to enable provider quota tracking,
see reset windows, and configure usage collection. Hover for compact provider
gauges. Collection and settings are managed in Rust. See the
[Agent Usage limits guide](docs/agent-usage.md) for supported sources and local
session setup.

### Live status bar

Always-on context for the focused tab — refreshed every couple of seconds, never gets stale:

- Process name, PID, elapsed time, memory
- Listening TCP ports (so you know when your dev server is up)
- Git branch, dirty indicator, ahead/behind remote
- Working directory (hover for full path)

### Theme-aware workspace
 Switch between light, dark, and system themes from the status bar. The chosen theme now applies across the whole application and the active terminal, so agent sessions stay readable in both light and dark modes.

### Supported agents

Most agents now tell the terminal what they are doing. They emit the **OSC 7501 program status protocol** on the stream the terminal already owns, so Agent Terminal reads their state directly: nothing to install, no config file of yours to edit, nothing leaving your machine.

| Agent | How state arrives | Comes back after a restart |
|---|---|---|
| [Claude Code](https://claude.ai/code) | ✅ Reports its own state | ✅ Reopens the conversation |
| [Codex CLI](https://github.com/openai/codex) | ✅ Reports its own state | ✅ Reopens the conversation |
| [opencode](https://github.com/sst/opencode) | ✅ Reports its own state | ➖ Plain shell |
| [Amp](https://ampcode.com) | ✅ Reports its own state | ➖ Plain shell |
| [Kimi Code](https://www.kimi.com) | ✅ Reports its own state | ✅ Reopens the conversation |
| [Kilo Code](https://kilo.ai) | 🧪 Hook integration | ✅ Reopens the conversation |
| [Mastra](https://mastra.ai) | 🧪 Hook integration | ➖ Plain shell |
| [Cursor](https://www.cursor.com) | 🔜 Planned | 🔜 Planned |
| [GitHub Copilot CLI](https://github.com/features/copilot) | 🔜 Planned | 🔜 Planned |

**How to read that:** ✅ the agent reports its own state, and Agent Terminal installs nothing. 🧪 the agent does not emit the protocol, so Agent Terminal registers a small hook in its config to hear about turns instead. 🔜 neither, yet. In the last column, ➖ means the agent documents no way to ask for its last conversation from the command line, so a tab that was running it comes back as a plain shell rather than as a guess.

**The list is not the gate.** Any program that implements OSC 7501 gets a live badge, a sidebar preview and notifications, whether or not Agent Terminal has heard of it. That already covers a good deal of what is shipping: Crush, Qwen Code, goose, Pi, Antigravity CLI, Docker Agent, Factory Droid, Mistral Vibe, OpenClaw, MiniMax Code and Qoder CLI all report status today. It is not limited to agents either, Hugo and Composer report their own progress the same way.

What being on the list adds is polish, not capability: the name the agent is actually called rather than a tidied-up version of whatever token it reported, recognition of its full-permissions flag, and knowing whether pressing Escape ends its turn. A brand mark is not on that list, because artwork is matched on the name a program reports and needs no entry here at all; several of the programs above already wear their own. Anything with no artwork falls back to a generic sparkle, which costs it nothing else.

Want your agent on the list, or found one the badge gets wrong? [Open an issue](https://github.com/DaniAkash/agent-terminal/issues/new) or [tell me on X](https://x.com/dani_akash_).

### Find your way back
`Cmd+P` opens a switcher for your recently used tabs — type a few letters, hit Enter, you're there.

### Keyboard shortcuts
- `Ctrl+T` — new tab in the active project
- `Ctrl+W` — close the active tab
- `Ctrl+Tab` / `Ctrl+Shift+Tab` — cycle tabs
- `Ctrl+1` … `Ctrl+9` — jump to project N
- `Cmd+P` — open the recent-tabs quick-switcher

---

## Tested on

| Platform | Status |
|---|---|
| macOS 13+ (Apple Silicon / Intel) | ✅ Daily driver |
| Zsh | ✅ Daily driver |
| Bash | ⚠️ Should work, lightly tested |
| Fish | ⚠️ Should work, lightly tested |
| Linux (x86-64) | 🚧 Experimental — AppImage, Debian and RPM builds |
| Windows | 🚧 Untested — contributors wanted |

## 🙏 Looking for contributors

The most useful thing you can do right now is **help bring Agent Terminal to Windows and Linux**. The Tauri + portable-pty stack underneath supports both, but I don't run those platforms day-to-day, so the integration work isn't happening on its own.

Specifically helpful:

- **Linux testers** — try a dev build, file what's broken (rendering, shell integration, keyboard shortcuts, anything).
- **Windows testers + developers** — Windows needs ConPTY-side adjustments and a separate shell-integration path; if you're up for Tauri/Rust work, this is the highest-leverage area to contribute.
- **Other agent integrations** — adding Cursor and other agents is a focused PR (see [CONTRIBUTING.md](./CONTRIBUTING.md) for the agent registry guide).
- **Bug reports + feature ideas** — open an issue, even rough ones.

If you're interested, [open an issue](https://github.com/DaniAkash/agent-terminal/issues/new) or [reach out on X](https://x.com/dani_akash_) — happy to pair / sync on direction.

---

## Roadmap

Already shipped:
- ✅ Project-scoped workspaces with persistent tabs
- ✅ Live status bar (process, git, cwd, ports, model)
- ✅ Agent detection and badges for any program that reports its own state
- ✅ Agent turn detection (idle / in-progress / awaiting / done / error)
- ✅ Keyboard shortcuts
- ✅ Universal macOS binary (Apple Silicon + Intel)
- ✅ Theme toggle with light / dark / system support
- ✅ Tabs that come back as the programs they were running

Coming next:
- 🚧 More agent integrations (Cursor, and more)
- 🚧 Linux support
- 🚧 Windows support
- 🚧 macOS App Store distribution

---

## Contributing

For development setup, project structure, code conventions, and the MOD-system guide for adding new agents:

→ **[CONTRIBUTING.md](./CONTRIBUTING.md)**

---

## License

MIT — see [LICENSE](./LICENSE).

Copyright © 2026 [Dani Akash](https://github.com/DaniAkash). If you build on this project, please retain the copyright notice as required by the MIT License.
