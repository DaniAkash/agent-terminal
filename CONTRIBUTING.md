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
- [Teaching an agent to come back (resume recipes)](#teaching-an-agent-to-come-back-resume-recipes)
- [Reporting a restart command (OSC 7577)](#reporting-a-restart-command-osc-7577)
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
The Linux bundle includes a standalone terminal sidecar; Linux packages are
experimental and are not yet part of the signed updater manifest. Notification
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

## Teaching an agent to come back (resume recipes)

A tab that was running an agent comes back running that agent. The process itself is gone, so what comes back is a command line rebuilt from the one that was observed, which means deciding flag by flag what is safe to apply a second time. That is agent knowledge, so it lives in the registry beside the hook and OSC signatures, as the optional `resume` field on `AgentProfile`.

```rust
resume: Some(ResumeRecipe {
    template: &["my-agent", "--continue"],
    flags: FLAGS,
    except: EXCEPT,
    env_keep: &["MY_AGENT_HOME"],
    session: SessionSource::None,
}),
```

`template` is the command the tab comes back as, with the surviving flags appended. The token `SESSION` in it is replaced with the id of the conversation the tab was in, and may only appear if `session` can find one.

**No recipe is a correct answer.** `resume: None` means a tab running that agent comes back as a plain shell in its last directory, which is a small disappointment. A recipe built on a flag nobody has read in that agent's own help is a command that does something nobody asked for, which is not. Read the flags off the installed binary's `--help`, or off the agent's published command reference, and if neither states how it reopens a conversation, leave the profile alone and say so in the pull request.

### The three flag policies

Every flag the agent was started with is read against `flags`, a table of `(name, FlagPolicy)` pairs matched on the flag name alone, so `--model` and `--model=sonnet` are the same entry.

| Policy | Meaning |
|---|---|
| `Keep` | Comes back as it was, with its value. |
| `Drop` | Was fine at launch and must not be applied again, because the recipe supplies what it asked for. Stripped from the rebuilt command. |
| `Refuse` | Listed only to say that it refuses, for a flag whose absence from the table would read as an oversight. |

**`Drop` is not a rejection, and this is the one that gets misread.** A tab started with `--continue` has a perfectly resumable session: the flag is dropped because the template is about to name that session itself, and passing both would either collide or fork. The same goes for the flags whose work already happened, such as one that created a worktree the resumed session will find still there.

**A flag that is not in the table refuses the whole resume.** This is the default and it is deliberate. An unread flag could have changed anything about the session, and a tab that comes back as a plain shell is a smaller surprise than one that comes back wrong, so the table is a list of what is allowed rather than a list of what is forbidden. It is also why a partial table is safe to ship: it can only be wrong in the direction of refusing something that would have worked.

Two consequences worth knowing before you write one:

- **A flag that skips the agent's permission prompts is `Keep`.** A session that was started with its guardrails down comes back with them down. That is deliberate, it is documented in the README, and it is pinned by a test per agent so it can never change by accident.
- **There is no arity table.** The filter knows which flags an agent has, not which of them take a value, and it guesses in the direction that keeps `--model sonnet` working: a plain word after a flag is read as its value. So a value-less `Keep` flag brings the following word along. Adding arity later is a deliberate change rather than a silent one, because the current behaviour is pinned by a test.

### Subcommands that must refuse

`except` lists the agent's subcommands. **List every one of them, aliases included, not the handful that look most like tools.** They all run under the same process name, so the scan sees `my-agent doctor` exactly as it sees a session, and without the entry it would come back rebuilt as an agent with the project's history loaded.

A token counts as a subcommand only in the one position a subcommand can be in, the first plain argument. After that it is an ordinary word, so a kept `--add-dir logs` keeps its value even when `logs` is a subcommand name. The cost of a long list is a false refusal: if the agent also takes a project directory in that position, `my-agent config` refuses instead of resuming. That trade is the right way round, because a false refusal costs a plain shell and reading a subcommand as a directory costs the wrong program.

### Finding the conversation

`SessionSource` says where, if anywhere, the conversation a tab was in can be found.

- **`ClaudeProjectDir`** is the shape where the agent keeps one transcript per session under a directory named after the project, and the filename is the id. The slug is measured, not derived: every character outside `[A-Za-z0-9-]` becomes a dash, nothing is collapsed, and the count is in UTF-16 code units, so an emoji leaves two dashes. The path is resolved through its symlinks first, because the agent names the directory after a path the OS already resolved while the tab's directory carries what the shell reported.
- **`None`** is for an agent that answers the question itself, with a flag such as `--continue` that means "the most recent conversation here". The template must then name no session, and a restored program starts in the directory the record names, so the directory the agent answers by is the right one.

- **`Reported`** is for an agent that names its own session in the restart command it reports over OSC 7577. These recipes live in their own table, described in [Reporting a restart command](#reporting-a-restart-command-osc-7577).

**The id is pinned while the agent is still running, not looked up when the tab is opened.** Restoring is lazy, so a tab can be opened days later, by which time "the newest session for this directory" is whichever conversation has been had since. For Claude Code the pin comes from Claude Code's own registry of running sessions, one `sessions/<pid>.json` per process under its config directory, read every two seconds and trusted only when its pid and start time match the live process, so it follows `/clear` and never mistakes a reused pid for the agent. Guessing by the one transcript whose mtime advanced survives only where it cannot be wrong, with no other agent of the same kind in that directory. There is no fallback to the newest transcript in the directory: a record that names no conversation comes back as a plain shell saying none was recorded, because with two agents in one directory the newest conversation is the other tab's. A hook that reports a `claude --resume <id>` command over OSC 7577 for Claude Code supplies the id when nothing was pinned; where both exist and disagree, the pin wins, because it is read from the registry continuously and checked against the process, while a report is only what was said last.

**Two tabs may not reopen one conversation.** Tabs in the same project share a session store, and for a `None` agent the directory is the conversation outright, so both cases end with the more recently active tab taking it and the other coming back as a plain shell naming the tab that took it. Handing two tabs the same conversation is worse than not resuming one of them.

`env_keep` names the variables that say where the agent keeps its sessions, such as `CLAUDE_CONFIG_DIR` or `CODEX_HOME`. Each one's value is read from the environment the agent was started with, stored in the record, and exported to the restored program so it reads the same store the recorded session was written to. Nothing else from the environment is read or carried. The value is stored in plaintext in `projects.json`, so a recipe must never keep a variable that can hold a secret.

### Testing a recipe

Unit tests go next to the profile. Each recipe should pin, at minimum: the template and session source, that each session-naming flag is `Drop`, that a one-shot or print-only flag refuses, that every name in `except` refuses, that a permission-skipping flag is `Keep`, and that no flag is listed twice.

```sh
cargo test --manifest-path apps/desktop/Cargo.toml --lib -- agents::
```

Then run it for real, because the part that matters has no cheap assertion. A dev build writes to `~/.config/agent-terminal-dev/`, so a production install is untouched.

1. `bun run tauri:dev`, open a tab, start the agent, and have a short exchange so the conversation exists on disk.
2. Read `projects.json` in that config directory and check the tab has a `resume` block whose `argv` is what you expect.
3. `kill -9` the app rather than quitting it. A clean quit would let a quit-time write cover for a missing one, and surviving the case where no handler runs is the whole point.
4. Relaunch, open the tab, and look at it. **The acceptance criterion is that the pane shows the prior conversation rather than a fresh banner**, which a script cannot tell apart from a successful resume of nothing.

Then the negative cases, each a real failure mode: a flag the table does not name must come back as a plain shell; a `Drop` flag must be absent from the rebuilt command while the resume still happens; a permission-skipping flag must be present, asserted on purpose; two tabs in one project must leave exactly one resuming; and a tab closed deliberately must not come back at all.

A tab resumes only under zsh and bash. Any other shell, fish included, has no clause for starting a recorded program and refuses before any of the above runs, so test under one of those two.

## Reporting a restart command (OSC 7577)

A program does not need an entry in this repository to come back after a restart. It can tell the terminal how to start it again, using the [Program Resume Protocol](https://www.superlogical.com/rex/docs/build/program-resume), which Agent Terminal implements at revision 0.6. Read the specification before you implement it; what follows is the short version and what this terminal does with it.

### Adopting it in a program

1. **Read `OSC7577_TOKEN` from your environment.** If it is not set, the terminal does not support the protocol, so do nothing. There is no query and no reply.
2. **Build the body.** `pid=<your pid>:time=<seconds since the epoch>:argv=<each argument as standard base64, joined by commas>`, optionally followed by `:cwd=<the absolute directory as base64>`. The first argument is a bare command name, looked up on `PATH` when it runs, or an absolute path. No argument may contain a control character.
3. **Compute the mac.** It is SHA-256 over the body, then `:`, then the token, as 64 lowercase hex characters. It is a plain hash with the token last, not an HMAC. Pipe the token in on standard input if you hash in a shell, so it never appears on a command line.
4. **Write the report to your terminal:** `ESC ] 7577 ; <body>:mac=<hex> ESC \`. Never write the token itself anywhere.
5. **Report a command that is safe to run again.** It may run after any restart, or never, and with a fresh environment: put anything your program depends on, such as a session id, a profile or a state file, into its arguments. Report again whenever it changes, for example when the user starts or switches a session.
6. **Send `clear=1` when the user ends your program** (`pid=<pid>:time=<now>:clear=1`, signed the same way), so it is not brought back. Do not send it on `SIGHUP`, `SIGTERM` or the loss of the terminal, because that is the restart the record exists for.
7. **Remove `OSC7577_TOKEN` from the environment of everything you start**, so a child cannot register itself in your place.

The specification's own wrapper does all of this in a few lines of shell:

```sh
#!/bin/sh
if [ -n "$OSC7577_TOKEN" ]; then
  args=$(for a in resume-wrap "$@"; do printf '%s' "$a" | base64 | tr -d '\n'; echo; done | paste -sd, -)
  body=$(printf 'pid=%s:time=%s:argv=%s' "$$" "$(date +%s)" "$args")
  mac=$(printf '%s:%s' "$body" "$OSC7577_TOKEN" | { sha256sum 2>/dev/null || shasum -a 256; } | cut -c1-64)
  printf '\033]7577;%s:mac=%s\033\\' "$body" "$mac" > /dev/tty
fi
unset OSC7577_TOKEN
exec "$@"
```

### What Agent Terminal does with a report

- **It ignores** a report whose mac does not match this tab's token, whose `time` is more than 60 seconds from the machine's clock, or whose `time` is earlier than the last report it accepted from the same pid. An ignored report changes nothing.
- **It rejects** a report that is malformed, repeats a key, lists a key in `need` that it does not implement, has a relative command or directory, or has both `argv` and `clear`. A rejection removes that pid's record, because its command has changed to one that cannot be held.
- **The pid must be a running process inside the tab**, below the tab's first process, or the first process itself once a restored program has replaced the shell. A report naming the tab's shell, or a process in another tab or outside the app, is not held.
- **It keeps at most eight records per tab**, one per pid, and a ninth evicts the oldest. The record of the process nearest the shell is the tab's.
- **A record is only a record.** Whether the command is written to disk and run again is decided by the resume rules, the same as for any program the app finds running: a built-in recipe for the agent, or a user rule. A user rule with `"detect": false` matches reported programs only, and a user rule asks in the pane before running unless it sets `"ask": false`.

The parser, the verification and the record store are in `apps/desktop/src-tauri/src/program_resume.rs`, with the specification's own examples as tests and a test that drives real reports from a shell on a real pty.

### Adding a built-in rule for an agent that reports itself

An agent that reports itself gets a built-in recipe in `REPORTED`, in `apps/desktop/src-tauri/src/agents/reported.rs`, so its tab comes back without anyone writing a rule.

```rust
ReportedRecipe {
    name: "my-agent",
    template: &["my-agent", "--session", "SESSION"],
    flags: &[("--no-banner", FlagPolicy::Keep)],
    env_keep: &[],
},
```

- **Evidence first.** Add an agent only once you have seen it emit the report: in its installed binary, for example a byte scan for `OSC7577_TOKEN` and `]7577;`, or in its published source. Another terminal shipping a rule for it is not evidence, because a terminal can supply a record through a hook of its own. Say in the pull request which you checked and which version first reports.
- **The template says where the session is.** Its second element is either a subcommand the session follows, as in `codex resume SESSION`, or the flag whose value is the session, as in `crush --session SESSION`. The session is read from the report and never looked up.
- **The flag table holds only what the agent's report was seen to contain.** Any other flag refuses, and so does any plain argument after the session. A refusal comes back as a plain shell naming the flag, which is the right answer for a flag nobody has read, and especially for one that skips the agent's permission prompts.
- **The name is the agent id** where the agent is also in the registry, so one entry in `resume-rules.json` turns off both ways it comes back.
- **Update the pinned list** in the `only_agents_verified_to_report_are_here` test, and add a test that the agent's real report shape comes back as the exact command.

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

Releases are tag-triggered. Pushing a `vX.Y.Z` (or `vX.Y.Z-rc.N`) tag fires the workflow, which builds, signs, and notarizes per-arch `.dmg`s in parallel, attaches them plus the updater bundles to a draft GitHub release, and publishes the updater manifest to the `release-manifest` branch.

### Cutting a release

1. **Bump the version** in three places so the tag matches the bundle metadata:
   - `package.json`
   - `apps/desktop/src-tauri/tauri.conf.json`
   - `apps/desktop/Cargo.toml`

   Then refresh `apps/desktop/Cargo.lock` (`cargo update -p agent-terminal`) and open a PR titled `chore(release): vX.Y.Z`. The `chore(release)` prefix is filtered out of the next changelog.

2. **Merge the bump PR**, then tag and push:

   ```sh
   git checkout main && git pull
   git tag vX.Y.Z
   git push origin vX.Y.Z
   ```

3. **Wait for the workflow** (~10 min). When it finishes, a draft release appears on the [releases page](https://github.com/DaniAkash/agent-terminal/releases) with:
   - 2× `Agent.Terminal_<version>_{aarch64,x64}.dmg` (versioned)
   - 2× `agent-terminal-{aarch64,x64}.dmg` (stable filenames for the README's `/releases/latest/download/` badges)
   - 2× `Agent.Terminal_{aarch64,x64}.app.tar.gz` + `.sig` (updater payloads)
   - 1× `latest.json` (manifest copy)

4. **Write the release notes** following the v0.1.x style: headline emoji, "Still pre-release" banner, **What's new** with feature blurbs, **Install** with both badge links, **Still on the heads-up list**, optional **Thanks**, **Feedback**.

5. **Publish**, and:
   - **Tick "Set as the latest release"** even if you're also ticking "Set as pre-release". This is required for `/releases/latest/download/` to redirect to this release — GitHub treats "latest" and "prerelease" as independent flags, but the `/latest/` redirect is off by default for pre-releases unless you opt in.
   - Verify the README badges actually resolve: `curl -ILo /dev/null https://github.com/DaniAkash/agent-terminal/releases/latest/download/agent-terminal-aarch64.dmg` should redirect to the new asset.

6. **Verify `latest.json`** at `https://raw.githubusercontent.com/DaniAkash/agent-terminal/release-manifest/latest.json` reflects the new version (cached ~5 min by raw.githubusercontent.com). Installed apps see the update on their next launch, or immediately via **Agent Terminal → Check for Updates…**.

### Test tags

For dry-runs (e.g., verifying a workflow change), push a `vX.Y.Z-rc.N` tag on a throwaway branch. The workflow treats it the same as a real release — full build, signing, notarization, draft release, manifest publish. Just don't publish the draft and don't tick "Set as latest"; delete the tag and draft afterwards if you want a clean releases page.

---

## License

By contributing, you agree that your contributions will be licensed under the [MIT License](./LICENSE).
