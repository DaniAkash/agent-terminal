# Program status

Any program can tell Agent Terminal what it is doing by writing the OSC 7501 program status sequence to the terminal it runs in. A program that reports gets the same treatment as a built-in agent: a live badge on its tab, a line in the tab's hover card, and a notification when it needs you. No configuration is involved, and nothing leaves your machine.

## What to send

Each report is one escape sequence written to standard output:

```
ESC ] 7501 ; state=<state> : app=<name> : msg=<base64> BEL
```

Fields are separated by `:` and any of them except `state` can be left out.

| Field | Meaning |
|---|---|
| `state` | `working`, `blocked`, `done`, `error`, `idle`, or `clear` to drop the record |
| `app` | A stable name for your program, such as `terraform` or `cargo`: letters, digits and `_.+-`, at most 32 characters. Lowercase matches the icon catalogue |
| `msg` | One line about what is happening now, base64 encoded |
| `title` | A short name for this piece of work, base64 encoded |
| `progress` | Percent complete, from 0 to 100 |
| `kind` | Why a `blocked` program is waiting: `permission`, `question` or `auth` |
| `id` | A record id, for a program that reports several pieces of work at once. Nested ids use `/` |

For example, a deploy tool waiting for approval:

```sh
printf '\033]7501;state=blocked:app=terraform:kind=permission:msg=%s\007' "$(printf 'Apply 3 changes?' | base64)"
```

## How the icon is chosen

The tab's icon follows the program, not the report. When `app` names a program with an icon in the catalogue, the report's badges are drawn on that program's own logo. A name the catalogue does not know gets a generic mark with the same badges.

A report from a program that is not the tab's first program, such as a watcher running beside an editor, does not change the row. It shows on that program's line in the hover card instead.

To ask for an icon for your program, [open an issue](https://github.com/DaniAkash/agent-terminal/issues/new) with its name and a link to its official logo.

## See also

- [Agents](agents.md) for the agents that report status today.
- [Projects and tabs](projects-and-tabs.md#program-icons) for how tabs choose their icons.
- [Terminal resume](terminal-resume.md#reporting-a-restart-command-osc-7577) for OSC 7577, which lets a program say how to restart it.
