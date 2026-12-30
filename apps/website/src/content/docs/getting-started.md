# Getting started

Agent Terminal is a desktop terminal for running AI coding agents. Tabs are grouped into projects, and each tab shows what its agent is doing. It is free and open source under the MIT license.

## Install

On macOS 13 or later, install the Homebrew cask:

```sh
brew install --cask daniakash/tap/agent-terminal
```

Or download a DMG from the [latest release](https://github.com/DaniAkash/agent-terminal/releases/latest): `agent-terminal-aarch64.dmg` for Apple Silicon, `agent-terminal-x64.dmg` for Intel. Both are signed and notarized, and the app updates itself when a new release is out.

Linux x86-64 builds are experimental: an AppImage, a `.deb` for Debian and Ubuntu, an `.rpm` for Fedora and RHEL, and a `.snap`, all on the same release page. The snap is not in the Snap Store, so install the downloaded file with `sudo snap install --dangerous --classic ./agent-terminal-amd64.snap`. An AppImage kept in a folder you can write to updates itself. For a read-only AppImage, a `.deb`, an `.rpm` or the snap, the app opens the new file's download when an update is out.

## First launch

1. Open Agent Terminal and choose **New project**. A project is a named group of tabs in the sidebar, and it starts with one shell tab.
2. Rename the project from its menu in the sidebar, and press ⌘T for another tab in it.
3. Install your coding agent with its own setup guide and start it in a tab, for example `claude` or `codex`. Its state shows up in the sidebar as soon as it starts working.

Your shell and its configuration are untouched: every tab runs your own login shell.

## Platforms and shells

| Platform or shell | Status |
|---|---|
| macOS 13+ on Apple Silicon or Intel | Daily driver |
| Zsh | Daily driver |
| Bash | Should work, lightly tested |
| Fish | Should work, lightly tested. Fish tabs do not resume after a restart |
| Linux x86-64 | Experimental: AppImage, Debian, RPM and snap builds |
| Windows | Untested, contributors wanted |

## Next

- [Projects and tabs](projects-and-tabs.md): grouping, moving and finding tabs.
- [Agents](agents.md): how agent state is detected.
- [Terminal resume](terminal-resume.md): what comes back after a restart.
- [Companion app](companion.md): follow your agents from your phone.
