/**
 * Composes the PTY tab id from a project id and a per-project tab id.
 *
 * IMPORTANT: this MUST match the Rust `compose_tab_id` in
 * `src-tauri/src/projects_cache.rs` byte for byte. Rust runs the same
 * formula when handing `TabSummary.tab_id` to the companion, so a drift
 * here silently produces two PtyMap entries for the "same" tab and the
 * two devices stop sharing a shell. Both sides are pinned by tests.
 */
export function makeTabKey(projectId: string, tabId: string): string {
  return `${projectId}:${tabId}`
}

/** The raw tab id, with the project prefix taken back off. */
export function rawTabId(projectId: string, composed: string): string {
  const prefix = `${projectId}:`
  return composed.startsWith(prefix) ? composed.slice(prefix.length) : composed
}

/**
 * Last path segment of a working directory, with a leading slash.
 *
 *   "/Users/you/code/agent-terminal" → "/agent-terminal"
 *   "/"                              → "/"
 */
export function cwdBasename(cwd: string): string {
  const trimmed = cwd.replace(/\/$/, '')
  const slash = trimmed.lastIndexOf('/')
  const last = trimmed.slice(slash + 1)
  return last ? `/${last}` : '/'
}

/**
 * A working directory shortened to fit a narrow surface.
 *
 * Two steps, in this order. The home directory becomes `~`, which is
 * both how the user writes the path themselves and the longest prefix
 * most paths share. Whatever is still over budget loses its middle, so
 * the two ends that identify a directory survive: the top of the tree
 * and the directory itself.
 *
 * Code points rather than UTF-16 units throughout, so a cut can never
 * split a surrogate pair and leave half a character on screen.
 *
 * `home` is optional because only one of the two apps can know it. The
 * phone never sees the desktop's home directory, so it gets the middle
 * ellipsis without the `~`.
 */
export function abbreviatePath(
  path: string,
  home: string | undefined,
  maxChars: number,
): string {
  const short = underHome(path, home)
  if (count(short) <= maxChars) return short

  const segments = short.split('/')
  const head = segments[0] ?? ''
  const tail = segments.slice(1)
  // Nothing to drop from the middle of a single segment, so the only cut
  // left is the start of the string.
  if (tail.length <= 1) return clipFromStart(short, maxChars)

  let kept = tail.slice(-1)
  for (let i = tail.length - 2; i > 0; i--) {
    const candidate = [tail[i] as string, ...kept]
    if (count(`${head}/…/${candidate.join('/')}`) > maxChars) break
    kept = candidate
  }
  const line = `${head}/…/${kept.join('/')}`
  return count(line) <= maxChars ? line : clipFromStart(line, maxChars)
}

function underHome(path: string, home: string | undefined): string {
  const trimmed = path.length > 1 ? path.replace(/\/$/, '') : path
  if (home === undefined || home === '') return trimmed
  const root = home.replace(/\/$/, '')
  if (trimmed === root) return '~'
  return trimmed.startsWith(`${root}/`)
    ? `~${trimmed.slice(root.length)}`
    : trimmed
}

function count(value: string): number {
  return [...value].length
}

/** Keeps the end, which is the part that names the directory. */
function clipFromStart(value: string, maxChars: number): string {
  const points = [...value]
  if (points.length <= maxChars) return value
  return `…${points.slice(points.length - (maxChars - 1)).join('')}`
}

/**
 * The name to show for a session.
 *
 * A name the user typed is always kept. Otherwise the directory stands in
 * for it, so an unnamed session reads as where it is rather than as the
 * order it happened to be created in, and it follows the shell as the
 * user moves around. The stored label is the fallback for a session whose
 * directory is not known yet, which is what a tree loaded from disk looks
 * like before the first shell-integration event.
 *
 * This lived in both apps, byte for byte, under comments in each asking
 * the other to stay in step. A session shown as `/control-center` on the
 * desktop and `shell 2` on the phone is the same session, and anyone
 * looking at both has to work that out for themselves.
 */
export function resolveTabLabel(
  tab: { label: string; userRenamed?: boolean | undefined },
  cwd: string | undefined,
): string {
  if (tab.userRenamed) return tab.label
  if (cwd) return cwdBasename(cwd)
  return tab.label
}
