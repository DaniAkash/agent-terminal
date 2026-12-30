# Agents

Agent Terminal tells a shell from an agent. When a tab is running a coding agent, its row in the sidebar shows the agent's mark and what it is doing, and the status bar counts how many agents are active across every project.

## What the states mean

| State | Meaning |
|---|---|
| Running | The agent is working on a turn |
| Waiting for you | The agent is blocked on you, for example on a question or a permission prompt |
| Done | The turn finished |
| Failed | The agent reported an error |
| Idle | The agent is at its prompt with no turn in progress |

An agent keeps the tab's icon and its status whatever it runs. The tools it starts, including another agent, appear when you hover the row, and they never take the agent's place.

Hover a tab to preview what its session is doing: the session's name, the agent's status line, why a turn is blocked, any subagents the turn started, the programs it is running and, when [usage limits](agent-usage.md) are on, how much of that agent's limit is left. A tab started with a flag that skips the agent's permission prompts, such as `--dangerously-skip-permissions` or `--yolo`, carries a 🤘 at the end of its row so you can see it at a glance.

When an agent needs you and you are not looking at its tab, the desktop shows a notification. A paired phone can pick up the ones you miss: see [Phone notifications](push-notifications.md).

## How state arrives

Most agents report their own state. They print the OSC 7501 program status protocol on the terminal stream they already write to, so Agent Terminal reads it directly: nothing to install, no config file of yours to edit, and nothing leaving your machine.

| Agent | How state arrives | After a restart |
|---|---|---|
| Claude Code | Reports its own state | Reopens the conversation |
| Codex CLI | Reports its own state | Reopens the conversation |
| opencode | Reports its own state | Plain shell |
| Amp | Reports its own state | Plain shell |
| Kimi Code | Reports its own state | Reopens the conversation |
| Kilo Code | Hook integration, experimental | Reopens the conversation |
| Mastra | Hook integration, experimental | Plain shell |
| Cursor | Planned | Planned |
| GitHub Copilot CLI | Planned | Planned |

Kilo Code and Mastra do not emit the protocol yet, so Agent Terminal registers a small hook in their config to hear about turns. A process and prompt check sits under every agent, so a badge never sticks after the agent exits.

## Any program can report

The list is not the gate. Any program that implements OSC 7501 gets a live badge, a sidebar preview and notifications, whether or not Agent Terminal knows its name. [Program status](program-status.md) explains what to send. Crush, Qwen Code, goose, Pi, Antigravity CLI, Docker Agent, Factory Droid, Mistral Vibe, OpenClaw, MiniMax Code and Qoder CLI all report status today.

Being on the list adds polish rather than capability: the agent's real name, recognition of its full-permissions flag, whether Escape ends its turn, and a way to bring it back after a restart. Crush, Pi and Mistral Vibe come back too, through the restart command they report themselves; see [Terminal resume](terminal-resume.md#programs-that-say-how-to-restart-them).

## Add an agent

Open an [issue](https://github.com/DaniAkash/agent-terminal/issues/new) to ask for one. To add it yourself, the [contributing guide](/CONTRIBUTING.md) covers agent profiles, the OSC 7501 report, hooks and terminal signals.
