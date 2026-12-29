# Status bar

The status bar along the bottom of the window follows the focused tab, so you can see what is running without leaving the terminal.

## Left side

- **Theme**: light, dark, or follow the system. The choice applies to the whole app and its terminals.
- **Companion**: pair a phone and manage paired devices. See [Companion app](companion.md).
- **Usage limits**: provider allowance and reset windows. See [Agent Usage limits](agent-usage.md).
- **Counts**: how many agents and other programs are running across every project, and how many failed.

## Right side

For the focused tab:

- The running process: how long it has been running, its memory, and any TCP ports it is listening on, so you know when a dev server is up.
- The model, when the agent was started with one.
- The git branch, with how far it is ahead of or behind its remote.
- The pull request for the branch, when the GitHub CLI (`gh`) is installed and signed in. Click it to open the pull request; hover it for its checks.
- The working directory. Hover it for the full path.

When an update is ready, a pill appears here too.
