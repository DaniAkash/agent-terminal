# Terminal resume

How a tab comes back running what it was running after Agent Terminal quits, crashes or the machine restarts. The first three sections are for anyone using it: what comes back and what does not, choosing what comes back with `resume-rules.json`, and programs that report how to restart them. The last two are for contributors teaching the app a new agent, and for anyone writing a program that reports its own restart command.

## Tabs come back to what they were running

Close the app, lose power, or kill it outright, and the next launch is not a row of empty shells. A tab that was running an agent comes back running that agent, in the directory it was in, with the conversation it was in reloaded.

Restoration is lazy. A tab comes back the first time you open it, which is the same moment its pane would have been created anyway, so relaunching after a crash with ten agent tabs does not start ten agents at once. An agent tab that should not wait to be noticed can come back with the app instead: **Restore at launch** in its context menu.

It is on by default and can be turned off for a project from the project's context menu. Starting a program unattended is a real action, so it has to be refusable. A tab that cannot come back comes back as a plain shell and says why in a dim line, because a resume that silently does not happen reads as a bug in the resume.

Recording and trusting are two questions. What a tab was running is written down whatever it was. Whether it may be started again is decided separately, and the answer is yes only for three kinds of program:

- **A recognised coding agent**, by a recipe built into the app: the agents with a way back in the last column of the table in [Supported agents](../README.md#supported-agents).
- **An agent that reported its own restart command** over OSC 7577, by a built-in recipe for that agent. See [Programs that say how to restart them](#programs-that-say-how-to-restart-them).
- **Anything you wrote a rule for** in `resume-rules.json`. See [Choosing what comes back](#choosing-what-comes-back).

Every other recorded program is kept and named but never started. Its pane comes back as a plain shell in the directory it was in, and the dim line names the program it was. Two tabs that were in the same conversation leave exactly one of them resuming, because handing both the same conversation is worse than not resuming one.

**What a restored tab is, and is not.** Each of these is a decision, not a gap waiting to be filled:

- **A flag that skips the agent's permission prompts comes back with it.** A tab started with `--dangerously-skip-permissions`, or whatever its agent calls the same thing, comes back still skipping them, and nothing asks you again. This is the most surprising thing the feature does. If a project should never be resumed with its guardrails already down, turn restoring off for that project.
- **Only the command that would be run again is written down.** For a program something trusts, `projects.json` holds the command line rebuilt by its recipe or rule, exactly what restoring the tab would run, and never the one that was observed. A prompt, a flag the recipe does not keep and the value of such a flag never reach it. An invocation the recipe refuses, such as `claude -p` or a rule's command with a flag the rule does not list, is written down with no command line at all, only the program's name and the reason, which names the flag and never its value. Since the observed command line is gone, changing a rule afterwards does not bring that tab back. Every other program is recorded by name alone. `projects.json` is plaintext on disk and an arbitrary command line can carry a bearer token or a database URL, so nothing is kept that would not be run.
- **A kept variable's value is stored in plaintext in `projects.json`. Never keep a secret.** A recipe or rule can name environment variables to carry into the restored program, and the value each had when the program started is written down beside the command it comes back as.
- **macOS hides the environment of Apple's own programs.** A kept variable is read from the environment the program was started with, and macOS does not let another process read that for its platform binaries, such as the tools in `/bin` and `/usr/bin`. A rule for one of those keeps nothing, so the restored program starts without the variable. A program you installed yourself, from Homebrew or anywhere else, is read normally. The value read is the one the program started with, not one it set later.
- **Terminal output is not restored.** A restored tab is a running program in the right directory, not the screen as you left it. Nothing writes scrollback to disk, so there is no earlier output to bring back.
- **Resume is not continue.** The agent reloads its conversation and waits at a prompt. The turn that was interrupted is not picked up, so a question it was halfway through answering comes back unanswered.
- **fish tabs do not resume.** Only zsh and bash carry the clause that starts a recorded program. A fish tab comes back as a plain shell in its last directory.
- **When a restored program exits, the tab is a plain shell.** Quitting the agent leaves you in the shell it was started from, exactly as it would have if you had started it yourself. It is not launched again.
- **A kept flag can bring the word after it along.** A recipe knows which flags its agent has, not which of them take a value, so a plain word following a flag that takes none is read as that flag's value. A tab started with `claude --verbose fix the bug` comes back with a stray `fix` rather than with the prompt you typed, and that one word is written down with the command.

## Choosing what comes back

`resume-rules.json` in `~/.config/agent-terminal/` lets you turn built-in recipes off and trust programs of your own. The app reads it at launch and again within a couple of seconds of any change. A development build reads `~/.config/agent-terminal-dev/` instead.

```json
{
  "defaults": true,
  "rules": {
    "claude-code": false,
    "npm-dev": {
      "command": ["npm", "run", "dev"],
      "flags": { "--port": "keep", "--open": "drop" },
      "directories": ["~/code/my-app"],
      "env": ["NODE_ENV"],
      "ask": true
    }
  }
}
```

With that file, `NODE_ENV=development npm run dev --port 3000 --open` started in `~/code/my-app/web` is recorded as `npm run dev --port 3000`, with `NODE_ENV=development`. After a crash the tab asks `Restart "npm run dev --port 3000" here? [y/N]` and, on `y`, runs `npm run dev --port 3000` with `NODE_ENV` set, without `--open`. `npm run migrate` is recorded by name only and comes back as a shell, because no rule names it. `npm run dev` in `~/elsewhere` comes back as a shell whose dim line names the directory. A Claude Code tab comes back as a shell saying `claude-code` is turned off.

The file holds two keys and nothing else:

- **`defaults`**, `true` unless you say otherwise. `false` turns off every built-in recipe. Tabs still come back as shells in their directories.
- **`rules`**, one entry per name. A name that is a built-in recipe takes only `true` or `false`: `false` turns that one off, and `true` turns it on even when `defaults` is `false`. The built-in names are `claude-code`, `codex`, `kilo` and `kimi` for agents the app recognises, and `codex`, `crush`, `pi` and `vibe` for agents that report themselves. `codex` covers both ways codex comes back. Any other name is a rule of yours.

A rule of yours is an object with these keys:

| Key | Meaning |
|---|---|
| `command` | Required. The exact start of the command line, as a list of words. The first word is a program name, never a path, and matches the program however it was invoked, so `npm` matches `/opt/homebrew/bin/npm`. Every other word must match exactly. There is no wildcard: a rule for `npm run dev` never matches `npm run migrate`. When two rules match, the longer `command` wins. |
| `flags` | What happens to each flag after `command`: `"keep"` brings it back with its value, `"drop"` strips it, `"refuse"` keeps the tab a shell. A flag that is not listed refuses, and so does any plain word after `command`, because it makes a different command. A bare `--` is a flag like any other here. |
| `directories` | If given, the program comes back only in these directories and the directories below them. Each is an absolute path, or one starting with `~/`. Symlinks are resolved on both sides, so `/tmp` and `/private/tmp` are one place. |
| `env` | Variable names to carry into the restored program, with the values it was started with. Stored in plaintext, as above. |
| `detect` | `true` by default: the rule matches a program the app finds running. `false` means it matches only a program that reported itself over OSC 7577. |
| `ask` | `true` by default. See below. |

**`ask` is on by default because a rule can name anything.** A built-in recipe restarts an agent, which reloads a conversation and waits at its prompt, so it never asks. A rule of yours can start a server, a build or a migration, and doing that unattended after a crash is a real action. So the tab prints the exact command it is about to run and reads one key from you, in the pane, after your shell's startup files have run. Only a lowercase `y` runs it. Anything else, Enter and a capital `Y` included, leaves a plain shell and says it was skipped, and that counts as the one attempt: the tab does not ask again. The command shown is printed as text, never run through the shell. Set `"ask": false` only for a command that is safe to repeat without you watching.

A file that is not valid JSON, has a top-level key other than these two, or gives one of them the wrong type is ignored as a whole and trusts nothing it did not validly say. A rule that fails its own checks is ignored on its own and the rest still load. Either way the app still launches, the error goes to its log, and a tab that asked to come back while the error stands shows it in its dim line.

## Programs that say how to restart them

A program can tell the terminal exactly how to bring it back, using the [Program Resume Protocol (OSC 7577)](https://www.superlogical.com/rex/docs/build/program-resume). Agent Terminal gives every tab's first process a fresh, random `OSC7577_TOKEN`. A program that reports signs its report with that token, so text that is merely printed, a file you `cat` or anything that arrives over `ssh`, can never register a command. A report is accepted only if its signature checks, it was made within the last minute, and the process it names is running inside that tab and is not the tab's shell. At most eight are kept per tab.

A reported command is held with its exact arguments, and it goes through the same trust as everything else: it is started again only if a built-in recipe or a rule of yours trusts it, and what is written down is the command that would be run again, never the report itself. A rule with `"detect": false` matches a reported program and nothing else.

These agents report themselves and come back through their own report, in exactly the session they were in:

- **Codex CLI**, from 0.176 on, when it runs with its default settings on a local terminal. Codex does not report when started with sandbox, approval, config override or profile options, or over `ssh`, and is then found by the process scan and comes back with `codex resume --last` in its directory.
- **Crush** from 0.103, **Pi** from 1.7 and **Mistral Vibe** from 3.2, when their report holds only the session. A report with other flags, such as an auto-approve flag, comes back as a plain shell that names the flag, rather than restarting with permissions nobody confirmed.

**Claude Code does not report itself.** It comes back through its own record of which conversation each running Claude Code process is in, the session registry under its config directory, checked against the process's start time so a reused process id is never mistaken for it. A hook installed by another tool can report a Claude Code tab over OSC 7577; its conversation is still taken from the registry where there is one, and from the report only where there is not. A Claude Code tab with no recorded conversation comes back as a plain shell rather than in whichever conversation was had in its directory last.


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
2. Read `projects.json` in that config directory and check the tab has a `resume` block whose `argv` is the command it would come back as: the template with the session filled in, then the kept flags, and nothing you typed after them. A flag the table refuses leaves no `argv`, and a `refusal` naming the flag instead.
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
