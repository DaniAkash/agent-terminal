# Contributing to Agent Terminal

Thank you for your interest in contributing. Agent Terminal is in early active development — contributions, bug reports, and ideas are all welcome.

Please follow our [Code of Conduct](./CODE_OF_CONDUCT.md) in all project spaces.

## Table of Contents

- [Prerequisites](#prerequisites)
- [Development setup](#development-setup)
- [Project structure](#project-structure)
- [Code conventions](#code-conventions)
- [Branch and commit conventions](#branch-and-commit-conventions)
- [Pull request process](#pull-request-process)
- [Adding a new agent (agent registry)](#adding-a-new-agent-agent-registry)
- [Terminal resume](#terminal-resume)
- [Reporting bugs](#reporting-bugs)
- [Requesting features](#requesting-features)
- [Releasing](#releasing)

---

## Prerequisites

| Tool | Version | Install |
|------|---------|---------|
| macOS | 13+ | — |
| Rust | stable | `curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs \| sh` |
| Bun | latest | `curl -fsSL https://bun.sh/install \| bash` |
| Xcode CLT | latest | `xcode-select --install` |

> **Note:** Windows support is on the roadmap but is not available yet. Linux desktop support is experimental.

### Linux development and packages

Linux sessions preserve the launcher PATH and append existing user-tool
directories so desktop launches can find tools installed outside `/usr/bin`.
Shell startup files still control version-manager and executable precedence.
The fallback recognizes Bun and npm prefixes, `PNPM_HOME`, and conventional
user bin directories. It never installs or downloads a tool.

For an installation in a custom directory, create
`${XDG_CONFIG_HOME:-$HOME/.config}/agent-terminal/environment.json`:

```json
{
  "extraPaths": ["~/tools/bin", "/opt/my-tools/bin"]
}
```

Entries must be absolute or start with `~/`; existing directories are appended
after inherited PATH entries, before automatic fallbacks. Invalid configuration
is reported to stderr and does not prevent shell startup. Development instances
use the `agent-terminal-dev` namespace. Reopen a session after changing this file.

If a command is missing, compare `command -v codex`, `command -v node`, and
`type -a codex` in the affected shell and your usual terminal. A custom npm
prefix in `~/.npmrc` is supported without running npm. Version managers such as
NVM, fnm, and asdf must initialize through your normal shell configuration;
Agent Terminal does not guess which installed runtime version you want.
`codex: command not found` indicates PATH discovery, while an interpreter
error from `/usr/bin/env node` indicates Node is missing from the shell PATH.
Errors referencing libraries under `/tmp/.mount_*` indicate an outdated
AppImage or a shell startup file reintroducing bundle paths. The app cleans
AppImage library and Python overrides for host processes, while keeping its
own GUI environment intact. macOS and Windows do not use the Linux PATH fallback.

The isolated environment tests use temporary home directories and fixture
executables rather than your personal configuration:

```sh
cargo test --locked --manifest-path apps/desktop/shell-env-tests/Cargo.toml
cargo build --locked --manifest-path apps/desktop/shell-env-tests/Cargo.toml
python3 -E apps/desktop/shell-env-tests/test_pty.py --probe apps/desktop/shell-env-tests/target/debug/agent-terminal-shell-env-tests
```

The PTY suite requires bash, fish, zsh and Node. It is run on Ubuntu 22.04/24.04,
Debian 12/13, Fedora's stable container and Arch. Those jobs validate shell
behavior; they do not certify graphical compatibility under every compositor.
After the build, separate jobs start the AppImage under Xvfb on each target
distribution and under headless Weston on Ubuntu. Debian and RPM jobs also
install and start their native package. These checks catch loader/startup
failures; visual correctness and real-agent interaction still need desktop
smoke testing before expanding the supported-platform claims.

Install Rust, Bun and the Tauri 2 Linux prerequisites for your distribution,
including WebKitGTK 4.1, GTK 3, OpenSSL, librsvg and a C toolchain. Install
`fish` to exercise fish integration and `lsof` for listening-port detection.
Run `bun install --frozen-lockfile` and `bun run tauri:dev` from the repository
root. Linux desktop notifications require a running notification service.

To build an x86-64 AppImage, Debian package and RPM from the repository root:

```sh
bun install --frozen-lockfile
bun build apps/desktop/src-tauri/sidecar/index.js --compile --outfile apps/desktop/src-tauri/sidecar/sidecar-bin
cd apps/desktop
bunx tauri build --config src-tauri/tauri.linux-bundle.conf.json
```

Artifacts are written under `apps/desktop/target/release/bundle/`. The
AppImage requires a compatible Linux desktop and FUSE; where FUSE is not
available, run it with `--appimage-extract` and launch the extracted `AppRun`.
The Linux bundle includes a standalone terminal sidecar. Linux packages are
experimental; stable releases sign the AppImage and add it to the updater
manifest, while the `.deb` and `.rpm` are direct downloads only. Notification
click routing is not available in the Linux notification backend.

---

## Development setup

```sh
# 1. Fork the repo on GitHub, then clone your fork
git clone https://github.com/<your-username>/agent-terminal.git
cd agent-terminal

# 2. Install frontend dependencies
bun install

# 3. Start the app in dev mode
bun run tauri:dev
```

The first build compiles the Rust backend from scratch — expect 3–5 minutes. Subsequent runs are much faster due to incremental compilation.

### Useful dev commands

```sh
bun run tauri:dev       # start app with hot-reload frontend + auto-rebuild Rust on changes
bun run lint            # run Biome (JS/TS) + Cargo Clippy (Rust)
bun run lint:fix        # auto-fix lint issues (safe fixes only)
bun run typecheck       # TypeScript type check (no emit)
bun run test            # run tests
bun run tauri:build     # production build → apps/desktop/target/release/bundle/
```

`bun run tauri:build` leaves out the history sidecar, the process that sends a tab's history to a phone or a reattached window. `tauri dev` runs it from source. To build a macOS app that ships it, the way releases do:

```sh
bun build apps/desktop/src-tauri/sidecar/index.js --compile --target=bun-darwin-arm64 \
  --outfile apps/desktop/src-tauri/sidecar/sidecar-bin-aarch64-apple-darwin
cd apps/desktop
bunx tauri build --target aarch64-apple-darwin --config src-tauri/tauri.macos-bundle.conf.json
```

Use `bun-darwin-x64` and `x86_64-apple-darwin` for an Intel build.

---

## Project structure

```
agent-terminal/
├── src/                        # React frontend
│   ├── components/             # Shared UI components
│   │   ├── StatusBar/          # StatusBarLeft, StatusBarRight, StatusBar
│   │   ├── Sidebar/            # SidebarProjectRow, SidebarTabItem
│   │   ├── TabBar/             # TabBar, tab pills
│   │   ├── AgentGlyph.tsx      # Brand mark + state badge for agent tabs
│   │   ├── DangerBadge.tsx     # Full-permissions indicator
│   │   └── agent.helpers.ts    # hasDangerFlag, parseModelFlag, deriveAgentState
│   ├── modules/
│   │   ├── stores/             # nanostores — $projects, $tabMeta, $navigation
│   │   ├── ipc/                # Tauri IPC command wrappers
│   │   └── mods/               # Frontend side of the MOD event system
│   └── screens/
│       └── workspace/          # Main workspace screen, types, helpers
│
├── apps/desktop/src-tauri/      # Rust backend
│   └── src/
│       ├── agents/             # Agent registry (single source of truth)
│       │   ├── mod.rs          # AgentProfile + AGENTS registry + lookups
│       │   ├── claude_code.rs  # one profile per agent (identity, state signals)
│       │   ├── codex.rs
│       │   ├── opencode.rs
│       │   └── assets/         # plugin assets for the agents still on hooks
│       ├── mod_engine/         # MOD system core
│       │   ├── engine.rs       # ModEngine: wires PTY output to registered MODs
│       │   ├── context.rs      # ModContext: per-tab context passed to each MOD
│       │   └── mods/           # Individual MOD implementations
│       │       ├── agent_identity.rs  # registry-driven agent detection -> badges
│       │       ├── agent_state.rs     # state engine (OSC 7501 records, hooks, title, floor)
│       │       ├── shell_process.rs   # process scan + registry-based identity
│       │       ├── process_tracker.rs
│       │       ├── dir_tracker.rs
│       │       └── git_monitor.rs
│       ├── program_status.rs   # OSC 7501 report parser + capability probe
│       ├── hook_config.rs      # installs and retires agent hooks from the registry
│       ├── pty_manager.rs      # PTY lifecycle (spawn, write, resize, close)
│       ├── shell_integration.rs # Writes OSC 7 / OSC 133 shell hook scripts
│       └── commands.rs         # Tauri IPC command handlers
```

The user docs at [agent-terminal.org/docs](https://agent-terminal.org/docs) are Markdown files inside the website, in [`apps/website/src/content/docs/`](./apps/website/src/content/docs). Edit them there; the site rebuilds from them. Link to another doc relative to the file (`agents.md#hooks`) and to any other repository file from the repository root (`/CONTRIBUTING.md`), so the links work on GitHub and on the site. A new page also needs a place in the sidebar order in `apps/website/src/lib/docs/docs.nav.ts`.

---

## Code conventions

### TypeScript / React

- **Formatter + linter:** [Biome](https://biomejs.dev) — run `bun run lint` before opening a PR
- **Imports:** always use `@/` path alias (never relative `../../`)
- **Components:** PascalCase `.tsx` files; supporting files use the satellite naming pattern:
  - `feature.helpers.ts` — pure functions, no React
  - `feature.hooks.ts` — custom React hooks
  - `feature.types.ts` — TypeScript types
- **State:** nanostores in `modules/stores/` prefixed with `$` (e.g. `$tabMeta`)
- **No biome-ignore comments:** fix lint issues properly; never suppress them
- **Cognitive complexity:** keep functions under Biome's limit (15); extract helpers when needed

### Rust

- **Formatter:** `rustfmt` (runs automatically in most editors with rust-analyzer)
- **Linter:** Clippy — run `bun run lint:rust` or `cargo clippy --all-targets`
- **No `unwrap()` in production paths** — use `?` or handle errors explicitly
- **MODs own their per-tab state** (allocate in `on_open`, drop in `on_close`); most agent work is data in the registry, see [Adding a new agent](#adding-a-new-agent-agent-registry) below

---

## Branch and commit conventions

Branch names follow [Conventional Branch](https://conventional-branch.github.io/):

```
feat/my-feature-name
fix/bug-description
docs/update-readme
refactor/mod-system-cleanup
chore/bump-deps
```

Commit messages follow [Conventional Commits](https://www.conventionalcommits.org/):

```
feat(status-bar): add memory usage display
fix(mod): correct port detection for IPv6 listeners
docs(contributing): add MOD system guide
refactor(sidebar): extract project row into separate component
chore: update tauri to 2.1.0
```

---

## Pull request process

1. **Fork** the repo and create your branch from `main`
2. **Make your changes** — keep PRs focused; one feature or fix per PR
3. **Run checks locally** before pushing:
   ```sh
   bun run lint
   bun run typecheck
   bun run test
   ```
4. **Open a PR** against `main` with a clear description of what changed and why
5. **Link any related issues** in the PR description
6. A maintainer will review and merge — please be patient during early development

---

## Adding a new agent (agent registry)

**An agent that reports OSC 7501 needs no registry entry at all.** The registry used to be the gate on whether a tab showed state. It is not any more: a program that emits the protocol gets a glyph, a sidebar preview card and notifications on the strength of its own reports, whether or not `apps/desktop/src-tauri/src/agents/` has ever heard of it.

A profile is still worth adding, but for polish rather than for capability. It buys exactly four things:

- a brand mark instead of the generic sparkle glyph,
- a curated `display_name` instead of a title-cased version of whatever id the program reported,
- danger-flag detection on the command line (`hasDangerFlag`),
- `interrupt_ends_turn`, for an agent whose turn ends on ESC or Ctrl-C without it saying so.

An agent that does **not** report the protocol still needs an entry, because the hook and OSC-title signals are declared there and both key off the registry id.

### How identity arrives

`TabState::identity()` in `mod_engine/mods/agent_state.rs` resolves who occupies a tab from three sources, strongest first:

| Source | When it applies |
|---|---|
| **Registry id from the process scan** | the foreground process basename matches a profile's `process_names`, or, for `runtime_wrapped: true`, the script path in its argv does. Canonical, and never churned once established: it is the key artwork and danger detection are looked up by. |
| **The report's own `app`** | nothing in the scan could be placed in the registry. Remembered for as long as any record lives, so a later report in the same turn may omit `app` without unnaming the tab. A subagent's claim stands in when the root never made one, since the spec has a child inherit identity from its ancestor. |
| **The foreground process name** | neither of the above, and the scan found exactly one program it could not place. The weakest source, and the only one available to a program that reports state without naming itself. |

The last two need a record to stand on. An unrecognised process that reports nothing is an ordinary command, not an agent, and must not turn the tab into one by running there.

**An adopted identity is released when the records clear or the shell prompt returns.** A `state=clear` report drops a record and its whole subtree, and the floor drops whatever is left the moment the process goes away or the prompt comes back. Only a registry id survives those moments: nothing stands behind an adopted identity, so if it were not let go along with its evidence, the tab would stay named after a program that has already exited.

**`app` is validated against the spec's alphabet, `[A-Za-z0-9_.+-]{1,32}`,** rather than against its length alone, because it becomes an id that is rendered as a name and carried into a notification subtitle. A program that sends anything else still has its state parsed and shown in full; only the name is dropped, and identity falls back to the program's process name. An id with no profile behind it is title-cased for display, so `qwen-code` reads as "Qwen Code".

### How state arrives

Most agents now report their own state. Claude Code, Codex CLI, opencode, Amp and Kimi Code all emit the **OSC 7501 Program Status Protocol** on the stream the terminal already owns:

```
ESC ] 7501 ; state=working:app=claude-code:msg=<base64> ST
```

Agent Terminal answers the capability probe from the PTY reader thread, parses every report in `src-tauri/src/program_status.rs`, and keeps one record per reported id in `agent_state.rs`. A report replaces its record wholesale, `state=clear` removes a record and all of its descendants, and a nested id gives a tab's subagents their own rows in the sidebar preview. Nothing is installed on the user's machine for these agents, and the reports never leave the process.

Four signals feed the state engine:

| Signal | What it is | Who it serves |
|---|---|---|
| **OSC 7501** | the program's own report: state, blocked kind, status message, title, progress, subagents | any program that emits it, registered or not |
| **Hooks** | lifecycle events the agent POSTs to a local server | Kilo Code, Mastra |
| **OSC title** | the agent's window title or progress marker | builds of the reporting agents that predate their own 7501 support |
| **Process / prompt floor** | process liveness plus shell-prompt return | every tab |

A 7501 record wins wherever one exists for the tab. The floor is agent-agnostic and always applies underneath: a killed agent emits nothing, so process liveness is what releases a badge that would otherwise stick.

Kilo Code and Mastra stay on hooks because they neither emit the protocol nor derive state from terminal output, so hooks are their only signal. The hook server, the local HTTP transport, `HookSpec`, and `HookInstall` all remain in the tree for them. Amp reports 7501 and never had hooks, and its OSC-title signature is kept as a fallback for builds older than the one that added reporting, the same reason Claude Code's and Codex's signatures were kept.

### What emitters actually do

Nothing in the protocol obliges an emitter to behave like the one you happened to test against, and shipped programs genuinely differ:

- **Probe or no probe.** Some probe for terminal support first and stay silent if nothing answers (Amp, Pi, Antigravity CLI, Kimi Code). Others emit unconditionally (Codex, Qwen Code, fx). Parsing is therefore never gated on a probe having been answered.
- **Subagents or not.** Some use nested record ids for their subagents (Claude Code, Kimi Code). Others deliberately report a root record only (Qwen Code). Flat and slash-nested ids are both accepted, and a tab with one record is as ordinary as a tab with six.
- **Opt-in switches.** Some gate reporting behind an environment variable (`PI_PROGRAM_STATUS`, `AGY_CLI_OSC7501`), so one build can be silent on your machine and chatty on someone else's.

Treat all of that as variation to absorb, never as behaviour to depend on. A signal that works only because an agent happens to probe, to nest, or to report unconditionally is a signal that breaks on the next agent.

### Five glyph states

A tab's badge has five states, not four. `error` is its own state with a red exclamation badge, fed by a `state=error` report; it is no longer folded into `completed`:

| Report | Wire word | Glyph |
|---|---|---|
| `idle` | `idle` | plain mark |
| `working` | `in-progress` | pulse ring |
| `blocked` | `awaiting` | amber bubble |
| `done` | `completed` | green check |
| `error` | `error` | red exclamation |

### The frontend emit and the notification are separate

`agent_state_changed` is not paired one-to-one with a notification any more. The frontend emit fires whenever the **state or the detail** changed, so a revised status line, a new subagent, or a progress bump reaches the sidebar mid-turn. `maybe_notify` fires only on a **state** change, because a notification is an interruption and a detail change is not. If you add a signal, keep that asymmetry: feeding every detail revision into the notification path would repeat the same alert for every line the agent rewrites inside one turn.

### Step 1: check whether it reports OSC 7501

Do this before writing anything. Run the agent under the reference harness at `apps/desktop/src-tauri/tests/tools/probe_harness.py`, which opens a PTY, answers the probe, and logs every report with its base64 decoded:

```sh
python3 -I apps/desktop/src-tauri/tests/tools/probe_harness.py \
  --seconds 55 --delay 8 --send "list the files here" -- my-agent
```

If reports come back, the agent already works: state, preview card and notifications, with no code change at all. Save the capture as a fixture under `tests/fixtures/osc7501/` if it shows something the existing captures do not, such as a new nesting shape or a state the parser has not seen, and stop there unless you also want the brand mark.

If the harness logs nothing, check for an opt-in switch before concluding the agent is silent, and remember that a probe-first emitter says nothing to a terminal that does not answer. Only then move on to the fallback signals.

### Step 2: add an agent profile

Optional for a reporting agent, required for one that needs hooks or a title signature. Create `apps/desktop/src-tauri/src/agents/<agent>.rs` and register it in `AGENTS` in `apps/desktop/src-tauri/src/agents/mod.rs`:

```rust
use super::AgentProfile;

pub static PROFILE: AgentProfile = AgentProfile {
    id: "my-agent",               // stable id used as the frontend agent_id and on the hook wire
    display_name: "My Agent",
    process_names: &["my-agent"], // foreground process basename(s) that identify this agent
    runtime_wrapped: false,       // true if it runs under node/bun/python (identity then walks argv)
    hook: None,                   // Some(HookSpec) only if the agent cannot report its own state
    osc: None,                    // Some(fn) if the agent paints its state into the terminal title
    interrupt_ends_turn: false,   // true if ESC / Ctrl-C is the only signal that the turn is over
};
```

Then wire it into the registry in `agents/mod.rs`:

```rust
pub mod my_agent;

pub static AGENTS: &[&AgentProfile] = &[
    // ... existing profiles ...
    &my_agent::PROFILE,
];
```

Match `id` to the `app` the agent reports where it reports one, so the scan and the report name the tab the same thing and the registry entry is the one that wins.

### Step 3: fall back to hooks or the title, only if it does not report

**Hooks.** Add a `HookSpec`, mapping each hook event name the agent emits to an `EventRole` (`SessionStart`, `Working`, `Blocked`, `Completed`, `SessionEnd`). The engine is role-driven, so the event names can be whatever the agent calls them. Pick the install kind:

- **`HookInstall::NativeConfig`** for agents with their own hooks settings file. Agent Terminal merges its hook command in non-destructively, preserving existing entries.
- **`HookInstall::Plugin`** for agents that load plugins from a directory. Add a plugin asset under `apps/desktop/src-tauri/src/agents/assets/` and reference it with `include_str!`. The plugin POSTs `{ "agent", "event", "tab_id", "session_id"? }` to the local hook server; the hook port reaches the shell as `AGENT_TERMINAL_HOOK_PORT` and the tab id as `AGENT_TERMINAL_TAB_ID`. Omit `session_id` when unknown, never send an empty string.
- **`HookInstall::TomlBlock`** and **`HookInstall::FlatJson`** for agents that take a managed block of `[[hooks]]` tables or a flat JSON hooks file. Both run a small action script that posts an already-resolved state.

Hooks cost the agent a subprocess spawn per event and need a file on the user's machine, so treat them as the fallback they are. If the agent later ships OSC 7501, set `hook: None` and add it to the startup migration in `hook_config.rs`: that pass removes the entries it installed, from both the release and dev namespaces, and retires the scripts and assets nothing names any more.

**OSC title.** If the agent paints its state into the terminal title or progress instead, add a pure function and set `osc: Some(...)`:

```rust
use super::{is_braille, OscState, OscView};

fn state_from_osc(view: &OscView) -> Option<OscState> {
    if view.title.trim_start().chars().next().is_some_and(is_braille) {
        return Some(OscState::Working);
    }
    // ... your idle / blocked signals ...
    None
}
```

Reference the agent's actual title output; do not scrape arbitrary screen text. Return `None` for "no opinion" rather than guessing, since a wrong opinion staled is worse than silence. A title signature is worth keeping even after the agent ships 7501, as a corrector for builds that predate it.

An agent with none of the three is still fine: it is detected by process name and gets working/idle from the floor.

### Step 4: frontend glyph

Artwork lives in `packages/core-ui`, is shared by the desktop app and the companion, and is keyed on **the name the program reports**, not on a registry entry. A program never added to the registry still gets a brand mark if its reported name has artwork.

Add the key to `AGENT_BRANDS` in `agent.registry.ts`:

```ts
'my-agent': {
  color: '#4285f4',
  glow: 'rgba(66,133,244,0.45)',
  displayName: 'My Agent',
  fullPermissionFlags: ['--dangerously-allow-everything'],
},
```

and to `AGENT_MARKS` in `agent.marks.ts`. Marks are **inline path data, not components**, so convert rects, circles and polygons to paths and preserve winding, or a non-zero fill will render wrong. Set `fillRule: 'evenodd'` only where the source relied on it:

```ts
'my-agent': {
  viewBox: '0 0 24 24',
  paths: ['M12 2 2 22h20z'],
},
```

Two things that bite here. Set `viewBox` to the artwork's own bounds rather than the exported canvas, or the mark renders inset and looks smaller than its neighbours. And check the result at **14px**, the size a tab row actually uses: a logo with fine interior detail turns to mud, and a legible sparkle beats an unreadable smudge, so simplify or omit rather than ship one.

All of this is optional. A key with no entry falls back to a generic sparkle and loses nothing else.

### Step 5: test

Add unit tests next to your profile (identity resolution, and the OSC signature if present), then:

```sh
cargo test --manifest-path apps/desktop/Cargo.toml --lib -- agents::
bun run tauri:dev
```

Launch the agent in a tab and verify the badge cycles idle -> in-progress -> awaiting -> completed, and that hovering the sidebar row shows the agent's own status line and any subagents. Then kill the agent mid-turn (Ctrl-C or close the pane) and confirm the badge returns to idle within a couple seconds rather than sticking. That is the floor doing its job, and for a program with no registry entry it is also what releases the tab's adopted name.

## Terminal resume

How a tab comes back after a restart is documented in the [Terminal resume guide](https://agent-terminal.org/docs/terminal-resume). Read it before adding resume support for an agent or changing how a restart command is rebuilt:

- [Teaching an agent to come back (resume recipes)](https://agent-terminal.org/docs/terminal-resume#teaching-an-agent-to-come-back-resume-recipes): flag policies, subcommands that refuse, finding the conversation, and testing a recipe.
- [Reporting a restart command (OSC 7577)](https://agent-terminal.org/docs/terminal-resume#reporting-a-restart-command-osc-7577): how any program can report its own restart command, and how to add a built-in rule for an agent that does.

## Reporting bugs

Open an issue on GitHub with:
- macOS version and chip (Apple Silicon / Intel)
- Agent Terminal version
- Steps to reproduce
- What you expected vs what happened
- Logs from the app (Help → Show Logs, if available) or the Tauri dev console

---

## Requesting features

- **New agent support:** [request on X →](https://x.com/dani_akash_)
- **Other features:** open a GitHub issue with the `enhancement` label and describe your use case

---

## Releasing

Releases are tag-triggered. Pushing a `vX.Y.Z` (or `vX.Y.Z-rc.N`) tag fires the workflow, which builds, signs, and notarizes per-arch `.dmg`s in parallel, builds the Linux packages, and attaches them plus the updater bundles to a draft GitHub release. Publishing a stable draft runs the workflow again, and only then does it write the updater manifest to the `release-manifest` branch, so installed apps are never offered assets that are still in a draft.

### Cutting a release

1. **Bump the version** in three places so the tag matches the bundle metadata:
   - `apps/desktop/package.json`
   - `apps/desktop/src-tauri/tauri.conf.json`
   - `apps/desktop/src-tauri/Cargo.toml`

   Then refresh `apps/desktop/Cargo.lock` (`cargo update -p agent-terminal`) and open a PR titled `chore(release): vX.Y.Z`. The `chore(release)` prefix is filtered out of the next changelog.

2. **Merge the bump PR**, then tag and push:

   ```sh
   git checkout main && git pull
   git tag vX.Y.Z
   git push origin vX.Y.Z
   ```

3. **Wait for the workflow** (about 35 minutes; v0.9.0 took 34, most of it attaching assets to the draft release). When it finishes, a draft release appears on the [releases page](https://github.com/DaniAkash/agent-terminal/releases) with:
   - 2× `Agent.Terminal_<version>_{aarch64,x64}.dmg` (versioned)
   - 2× `agent-terminal-{aarch64,x64}.dmg` (stable filenames for the README's `/releases/latest/download/` badges)
   - `Agent.Terminal_aarch64.app.tar.gz` and `Agent.Terminal_x64.app.tar.gz`, each with a `.sig` (updater payloads)
   - `agent-terminal_<version>_amd64.AppImage` + `.sig` (the Linux updater payload), and `agent-terminal-amd64.AppImage`, `agent-terminal-amd64.deb`, `agent-terminal-x86_64.rpm`, `agent-terminal-amd64.snap` (stable filenames), plus versioned `.deb`, `.rpm` and `.snap`
   - 1× `latest.json` (the manifest the feed is updated from once you publish)

4. **Write the release notes** following the v0.1.x style: headline emoji, "Still pre-release" banner, **What's new** with feature blurbs, **Install** with both badge links, **Still on the heads-up list**, optional **Thanks**, **Feedback**.

5. **Publish**, and:
   - **Tick "Set as the latest release"** even if you're also ticking "Set as pre-release". This is required for `/releases/latest/download/` to redirect to this release — GitHub treats "latest" and "prerelease" as independent flags, but the `/latest/` redirect is off by default for pre-releases unless you opt in.
   - Verify the README badges actually resolve: `curl -ILo /dev/null https://github.com/DaniAkash/agent-terminal/releases/latest/download/agent-terminal-aarch64.dmg` should redirect to the new asset.

6. **Check the Publish updater manifest run** that publishing started. It fails if the tag is not `vX.Y.Z`, the version is not newer than the live feed, or a platform, signature or asset is missing, and a red run means the feed did not move.

7. **Verify `latest.json`** at `https://raw.githubusercontent.com/DaniAkash/agent-terminal/release-manifest/latest.json` reflects the new version (cached ~5 min by raw.githubusercontent.com). Installed apps see the update on their next launch, or immediately via **Agent Terminal → Check for Updates…**.

### Test tags

For dry-runs (e.g., verifying a workflow change), push a `vX.Y.Z-rc.N` tag on a throwaway branch. The workflow treats it the same as a real release up to the draft: full build, signing and notarization. It never reaches the update feed, which only moves when a stable release is published. Just don't publish the draft and don't tick "Set as latest"; delete the tag and draft afterwards if you want a clean releases page.

---

## License

By contributing, you agree that your contributions will be licensed under the [MIT License](./LICENSE).
