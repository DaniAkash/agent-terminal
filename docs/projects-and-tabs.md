# Projects and tabs

The sidebar holds your projects, and each project holds its tabs. Every tab remembers its working directory, so switching projects never loses your place.

## Projects

Choose **New project** at the bottom of the sidebar. A new project starts with one shell tab, in the directory of the tab you were on. Each project's menu can rename it, open a new tab in it, turn [terminal resume](terminal-resume.md) off for it, or remove it.

⌘1 to ⌘9 jump to the first nine projects. ⌘B hides or shows the sidebar.

## Tabs

⌘T opens a tab in the active project and ⌘W closes the active tab. If a program is still running in it, Agent Terminal asks before closing. ⌘⇧T reopens the last closed tab in its original project.

Each tab's row shows a status icon for its agent, and its menu can rename the tab or close it. A tab you have not named shows the last folder of its working directory, such as `/my-app`; a name you type is always kept.

## Move tabs and projects

- **Drag** a tab to reorder it, or drop it on another project to move it there. The program in it keeps running, in the same directory.
- **Move to project** in a tab's menu does the same from the keyboard or for long lists.
- **Drag a project** to change the project order.

Pinning was removed in v0.9.0: order tabs and projects by dragging instead.

## Find a tab

⌘P opens the switcher for recently used tabs. Type a few letters and press Enter to jump there. The sidebar's **Recent** view lists the same tabs in the order you used them.

## When the app restarts

A tab that was running a recognised agent comes back running it, with its conversation loaded. See [Terminal resume](terminal-resume.md) for what comes back, what does not, and how to turn it off for a project.
