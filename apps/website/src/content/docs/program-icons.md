# Program icons

Every tab in the sidebar shows what it is running: an agent's mark, the logo of a program, or a dot for a shell waiting at its prompt. You can tell the dev server from the editor from the agent without opening a single tab.

![The sidebar with five projects. Tabs show the Claude Code mark and the npm, Neovim, Go, Vim, tmux, Git, Codex, FFmpeg, Python and Bun logos.](../../../static/screenshots/program-icons/sidebar-dark@2x.webp#gh-dark-mode-only)
![The sidebar with five projects. Tabs show the Claude Code mark and the npm, Neovim, Go, Vim, tmux, Git, Codex, FFmpeg, Python and Bun logos.](../../../static/screenshots/program-icons/sidebar-light@2x.webp#gh-light-mode-only)

## What the icon shows

A tab's icon is the first of these that applies:

1. **An agent.** Claude Code, Codex and the other supported agents keep their own mark and their live status, whatever they run. See [Agents](agents.md).
2. **A program.** With no agent running, the tab shows the logo of the program you started, such as Vim, tmux or the npm script behind your dev server.
3. **A shell at its prompt.** The dot, which lights green for a few seconds after a command succeeds and red after one fails.

A program's logo carries no status of its own. A program that reports its progress gets the same badges as an agent: see [Program status](program-status.md).

## When a tab runs several programs

The program you started first keeps the icon. Whatever it starts afterwards counts as another program in the same tab: the Vite server behind `npm run dev`, or the tests and searches an agent runs while it works.

Hover a tab, or move to it with the keyboard, to see those other programs next to its name, with its card open.

| At a glance | On hover |
| --- | --- |
| ![The sidebar with Claude Code tabs that are working, waiting and done, and tabs marked with program logos.](../../../static/screenshots/program-icons/glance-dark@2x.webp#gh-dark-mode-only)![The sidebar with Claude Code tabs that are working, waiting and done, and tabs marked with program logos.](../../../static/screenshots/program-icons/glance-light@2x.webp#gh-light-mode-only) | ![A Claude Code tab on hover with the Vite, esbuild and Bun logos, and its card open.](../../../static/screenshots/program-icons/hover-dark@2x.webp#gh-dark-mode-only)![A Claude Code tab on hover with the Vite, esbuild and Bun logos, and its card open.](../../../static/screenshots/program-icons/hover-light@2x.webp#gh-light-mode-only) |

![A Claude Code tab on hover, showing the Vite, esbuild and Bun logos before its full-permissions badge.](../../../static/screenshots/program-icons/hover-stack-dark@2x.webp#gh-dark-mode-only)
![A Claude Code tab on hover, showing the Vite, esbuild and Bun logos before its full-permissions badge.](../../../static/screenshots/program-icons/hover-stack-light@2x.webp#gh-light-mode-only)

The row shows up to three of them, then a count for the rest.

A tab started with all permissions keeps its 🤘 at the end of the row, after the program logos, so the warning never moves or hides.

## The hover card

Rest the pointer on a tab to open its card. Under **Running**, the card names up to five of the tab's other programs, then says how many more there are. An agent's card also shows:

- the session name, when the agent gives its conversation one, as Claude Code does;
- how much of your usage limit is left with that agent's provider (see [Agent Usage limits](agent-usage.md));
- **Started with all permissions**, for a tab with the 🤘.

## In the switcher and on your phone

⌘P lists your recent tabs with the same icons. The companion app shows each tab's icon in the session list and at the top of the tab, on iPhone and Android. The phone shows the main icon only; the other programs a tab runs are listed on the desktop.

![The companion's session list on an iPhone and a Pixel, with the Claude Code marks and the npm, Neovim, Go, Vim, tmux, Git and Codex logos.](../../../static/screenshots/program-icons/companion-sessions-dark-framed@2x.webp#gh-dark-mode-only)
![The companion's session list on an iPhone and a Pixel, with the Claude Code marks and the npm, Neovim, Go, Vim, tmux, Git and Codex logos.](../../../static/screenshots/program-icons/companion-sessions-light-framed@2x.webp#gh-light-mode-only)

## Which programs have icons

More than a hundred programs have their own logo, including:

- **Editors and terminals:** Neovim, Vim, Helix and tmux
- **JavaScript:** Node.js, npm, pnpm, Yarn, Bun, Deno, Vite, Next.js, Expo, Jest, Vitest and Playwright
- **Languages:** Python, Go, Rust, Ruby, Java, Swift, Zig, uv and Poetry
- **Infrastructure:** Docker, Podman, Kubernetes, Helm, Terraform, OpenTofu and Pulumi
- **Databases:** PostgreSQL, MySQL, Redis, SQLite, MongoDB and DuckDB
- **Everyday tools:** Git, GitHub CLI, Homebrew, Make, FFmpeg, Ollama, Stripe and Supabase

Tools without a brand of their own, such as `htop`, `ssh`, `less` and `grep`, get a plain symbol.

## Troubleshooting

**A program shows no icon.** It has no logo in the catalogue yet, so the tab keeps the dot. An interpreter running a script, such as `python3 train.py`, also shows no icon for now, while a bare `python3` does. To ask for a program, [open an issue](https://github.com/DaniAkash/agent-terminal/issues/new/choose) with its name and a link to its official logo.

**A quick command never appears.** A program has to run for a couple of seconds before it gets an icon, so commands like `git status` and `ls` never flash in the sidebar.

**An agent's tools never take its place.** That is on purpose. Hover the agent's tab to see what it is running.
