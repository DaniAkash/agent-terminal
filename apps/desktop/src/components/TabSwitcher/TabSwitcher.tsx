import { orderByRecency, type SessionRow } from '@agent-terminal/core-ui'
import { useStore } from '@nanostores/react'
import { useEffect, useMemo, useState } from 'react'
import { useHotkeys } from 'react-hotkeys-hook'
import { DIALOG_WIDTH } from '@/components/DialogFrame/dialog-frame.constants'
import { toSessionNodes } from '@/components/Sidebar/sidebar.helpers'
import { TabChip } from '@/components/TabChip/TabChip'
import {
  filterSwitcherRows,
  formatRelativeTime,
} from '@/components/TabSwitcher/tab-switcher.helpers'
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command'
import { cn } from '@/lib/utils'
import { Keys, Mod } from '@/modules/keymap/keys'
import {
  $activeProjectId,
  $activeTabId,
  navigateToTab,
} from '@/modules/stores/$navigation'
import { $projects } from '@/modules/stores/$projects'
import { $tabMeta } from '@/modules/stores/$tabMeta'
import { $tabRecencyTimes } from '@/modules/stores/$tabRecency'
import {
  $tabSwitcherOpen,
  setTabSwitcherOpen,
  toggleTabSwitcher,
} from '@/modules/stores/$tabSwitcher'

/* ---------------------------------------------------------------------------
 * TabSwitcher — Cmd+P quick-switch palette.
 *
 * Lists every open tab sorted by recency. Filterable by typing into the
 * search input — case-insensitive substring match across label + project
 * name + cwd (filterSwitcherRows). Substring rather than fuzzy on purpose
 * so the recency order is preserved among matches; a fuzzy scorer would
 * re-rank by score and break that.
 *
 * Enter switches to the selected tab. Rank shown for every visited tab —
 * no cap, unlike the sidebar's 1..10 ambient badge.
 * -------------------------------------------------------------------------*/

// Owns its Cmd+P hotkey so WorkspaceLayout can just render `<TabSwitcher />`.
// The open state lives in `$tabSwitcherOpen` so other chrome can open it.
const hotkeyOpts = { preventDefault: true, enableOnFormTags: true } as const

export function TabSwitcher() {
  const open = useStore($tabSwitcherOpen)

  // ⌘P — toggle. Matches VS Code / Cursor / Sublime quick-switcher.
  // preventDefault suppresses the webview's default print dialog.
  useHotkeys(`${Mod.Meta}+${Keys.P}`, toggleTabSwitcher, hotkeyOpts)

  const projects = useStore($projects)
  const recencyTimes = useStore($tabRecencyTimes)
  const tabMeta = useStore($tabMeta)
  const activeProjectId = useStore($activeProjectId)
  const activeTabIds = useStore($activeTabId)
  const [query, setQuery] = useState('')

  // Re-render every 30s while open so "3m ago" stays fresh without
  // invalidating sidebar subscribers.
  const [tick, setTick] = useState(0)
  useEffect(() => {
    if (!open) return
    const id = setInterval(() => setTick((n) => n + 1), 30_000)
    return () => clearInterval(id)
  }, [open])

  // Reset query each time the dialog opens. Otherwise a previous search
  // lingers and the user sees a filtered list when they expected the full
  // recency view.
  useEffect(() => {
    if (open) setQuery('')
  }, [open])

  const rows = useMemo(
    () =>
      orderByRecency(
        toSessionNodes({
          projects,
          tabMeta,
          recencyTimes,
          activeProjectId,
          activeTabIds,
          now: Date.now(),
        }),
      ),
    [projects, recencyTimes, tabMeta, activeProjectId, activeTabIds],
  )

  const filtered = useMemo(
    // The palette is the one surface that keeps never-opened sessions:
    // search needs full coverage, so no rank filter here.
    () => filterSwitcherRows(rows, query, (r) => tabMeta[r.key]?.cwd),
    [rows, query, tabMeta],
  )

  function handleSelect(row: SessionRow): void {
    setTabSwitcherOpen(false)
    if (!row.isCurrent) navigateToTab(row.projectId, row.tabId)
  }

  // Recompute `now` on each render (including the 30s tick) so the
  // relative-time formatter stays fresh.
  // biome-ignore lint/correctness/useExhaustiveDependencies: tick forces refresh
  const now = useMemo(() => Date.now(), [tick, open])

  return (
    <CommandDialog
      open={open}
      onOpenChange={setTabSwitcherOpen}
      title="Tab switcher"
      description="Jump to a recently active tab"
      // VS Code-style placement: pinned near the top. Horizontal centring
      // is inherited from DialogContent so the switcher stays put whatever
      // the sidebar is doing; anchoring it to the terminal area meant a
      // resizable sidebar dragged the switcher around, and a hidden one
      // left it offset by half a sidebar that was not on screen.
      className={cn('top-16', DIALOG_WIDTH.palette)}
    >
      {/* shouldFilter=false: we own the filter (filterSwitcherRows) so we
          can preserve recency order among matches. cmdk's default filter
          would score-sort and lose the recency ranking. */}
      <Command shouldFilter={false}>
        <CommandInput
          placeholder="Search tabs…"
          value={query}
          onValueChange={setQuery}
        />
        <CommandList className="max-h-[380px] p-1.5">
          <CommandEmpty className="text-body py-8 opacity-60">
            No matching tabs.
          </CommandEmpty>
          {filtered.map((row, idx) => (
            <CommandItem
              key={row.key}
              // cmdk derives data-selected from a strict value-string match
              // (state.value === item.value), so any two items sharing the
              // same value collapse into one selection slot — Enter always
              // fires the first match because cmdk's lookup uses
              // querySelector('[data-selected=true]'). Prefix with the row
              // index so the value is guaranteed unique even if a future
              // change ever lets tabKey collide. onSelect uses a closure
              // over `row` so the value itself is never dispatched.
              value={`${idx}|${row.key}`}
              onSelect={() => handleSelect(row)}
              className={cn(
                // Layout: comfortably padded row, fixed-rhythm gap.
                'group/row relative my-0.5 flex items-center gap-3 px-3 py-2.5',
                // Visible selected/hover state (cmdk sets data-selected
                // on both keyboard nav and mouseover): primary-soft is the
                // colored 10-14% wash that pairs with the primary rail.
                'data-[selected=true]:bg-primary-soft',
                'data-[selected=true]:text-foreground',
                // Left bar, invisible by default, primary when selected.
                "before:absolute before:top-2 before:bottom-2 before:left-0 before:w-[3px] before:rounded-r before:bg-transparent before:content-['']",
                'data-[selected=true]:before:bg-primary',
                'before:transition-colors',
                row.isCurrent && 'opacity-55',
              )}
            >
              {/* Rank — fixed-width column so digits line up across rows. */}
              <span
                aria-hidden="true"
                className="text-mono-caption w-5 shrink-0 text-right font-mono tabular-nums opacity-45 group-data-[selected=true]/row:opacity-80"
              >
                {row.rank > 0 ? row.rank : ''}
              </span>

              {/* Status icon slot, fixed 16px square. TabChip's AgentGlyph
                  (14px) centres inside; dot icons sit centred too. Keeps
                  the label column origin stable across icon types.
                  DangerBadge intentionally omitted (default false); the
                  palette is dense enough without it, and the sidebar
                  already carries that signal. */}
              <div className="flex size-4 shrink-0 items-center justify-center">
                <TabChip
                  tabId={row.key}
                  density="comfortable"
                  active={row.isCurrent}
                />
              </div>

              {/* Label + meta — two lines, comfortable leading. */}
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline gap-2">
                  <span className="text-mono-label truncate font-mono">
                    {row.label}
                  </span>
                  {row.isCurrent && (
                    <span className="text-caption shrink-0 opacity-50">
                      (current)
                    </span>
                  )}
                </div>
                <div className="text-mono-caption mt-1 truncate font-mono opacity-55">
                  <span className="opacity-90">{row.projectName}</span>
                  {tabMeta[row.key]?.cwd && (
                    <>
                      <span className="opacity-50"> · </span>
                      {/* Full cwd path here (not the basename) — the
                          label already shows the basename for un-renamed
                          tabs, so basename in meta would just repeat it.
                          Full path adds context (which subfolder of which
                          project). truncate handles overflow. */}
                      {tabMeta[row.key]?.cwd}
                    </>
                  )}
                  <span className="opacity-50"> · </span>
                  {formatRelativeTime(now, row.lastActiveAt)}
                </div>
              </div>
            </CommandItem>
          ))}
        </CommandList>
      </Command>
    </CommandDialog>
  )
}
