import { useStore } from '@nanostores/react'
import React, { useCallback, useEffect, useRef } from 'react'
import { WTermTerminal } from '@/components/WTermTerminal/WTermTerminal'
import type { WTermHandle } from '@/components/WTermTerminal/wterm-terminal.handle'
import { IPC } from '@/modules/ipc/commands'
import { onPtyExit, onPtyRespawned } from '@/modules/ipc/events'
import { openResumedTab } from '@/modules/resume/restore'
import {
  registerTerminalHandle,
  unregisterTerminalHandle,
} from '@/modules/stores/$activeTerminal'
import {
  $openingTabs,
  markOpened,
  markOpening,
} from '@/modules/stores/$openingTabs'
import { $tabMeta } from '@/modules/stores/$tabMeta'

/**
 * The line a tab shows when it had a record and came back as a shell anyway.
 *
 * The reason can name a directory or the program the tab was running, and
 * both come from outside the app: a path from an OSC 7 the shell emitted, a
 * program name from the process scan. Control characters are scrubbed the
 * same way the restart banner scrubs them: without that, a directory holding
 * `%1B` would inject escapes through this line.
 */
function refusalBanner(reason: string): string {
  return dimLine(`Not resumed: ${reason}`)
}

function dimLine(text: string): string {
  const safe = text.replace(/\p{Cc}/gu, '?')
  return `\r\n\x1b[2m[${safe}]\x1b[0m\r\n`
}

type Props = {
  /** The key the terminal runs under; it stays put when the tab moves. */
  tabKey: string
  projectId: string
  tabId: string
  /** Where the tab last was. May name a directory that no longer exists;
   *  Rust checks it and falls back to `projectPath`. */
  cwd: string | undefined
  projectPath: string
  /** True when this tab is the currently visible one. Used to auto-focus
   *  the terminal so the user can type immediately after switching tabs
   *  or projects without needing to click into the terminal first. */
  isActive: boolean
}

export const TerminalPane = React.memo(function TerminalPane({
  tabKey,
  projectId,
  tabId,
  cwd,
  projectPath,
  isActive,
}: Props) {
  const handleRef = useRef<WTermHandle | null>(null)
  // Reactive read — flips on the next render whenever ClaudeCodeMod /
  // CodexMod sets or clears `type === 'agent'` for this tab. The
  // key handler reads it (via ref) on the next keypress.
  const allTabMeta = useStore($tabMeta)
  const isAgent = allTabMeta[tabKey]?.type === 'agent'

  // Auto-focus the terminal when this tab becomes active.
  //
  // The effect runs after React has painted, which means WorkspaceView has
  // already applied `display: block` to the container div. Calling focus()
  // on a display:none element is a no-op, so the paint-after timing
  // here is load-bearing — do not call focus() synchronously on prop change.
  useEffect(() => {
    if (isActive) {
      handleRef.current?.focus()
    }
  }, [isActive])

  // Registry membership is mount-scoped, not isActive-scoped. The cleanup
  // reads handleRef.current at teardown time — so an unmount AFTER a
  // late handleReady registration still unregisters the handle, instead
  // of leaking it.
  useEffect(() => {
    if (handleRef.current) {
      registerTerminalHandle(tabKey, handleRef.current)
    }
    return () => {
      if (handleRef.current) {
        unregisterTerminalHandle(tabKey, handleRef.current)
      }
    }
  }, [tabKey])

  // Called once when the terminal is ready.
  //
  // Pty lifecycle is owned by the store, not this component:
  //   - openTab is idempotent — returns true if a new pty was spawned,
  //     false if one is already running for this tabKey.
  //   - If a call is already in-flight for this tabKey (StrictMode fires
  //     onReady twice on dev), skip it.
  //   - On the reconnect path the backend writes the screen the pty was
  //     showing into the channel, so there is nothing to poke here.
  //
  // Data arrives via the per-tab Channel passed to openTab — no global event
  // bus listener, no fan-out to other tabs.
  const handleReady = useCallback(
    (handle: WTermHandle) => {
      handleRef.current = handle
      registerTerminalHandle(tabKey, handle)

      // In-flight opens are tracked per tab so a second call (React
      // StrictMode firing onReady twice when WASM is cached) cannot spawn
      // two ptys and show a double prompt, and so the tab cannot be moved
      // while its open is still working from the place it had.
      if ($openingTabs.get().has(tabKey)) return
      markOpening(tabKey)

      const open = async () => {
        // Spends the tab's one resume attempt and writes it down before
        // anything is spawned, and gives it back if the record is refused.
        const opened = await openResumedTab(
          tabKey,
          projectId,
          tabId,
          cwd,
          projectPath,
          (data) => {
            handleRef.current?.write(data)
          },
        )
        if (opened.resumeWarning) {
          handleRef.current?.write(dimLine(opened.resumeWarning))
        }
        if (opened.resumeRefused) {
          handleRef.current?.write(refusalBanner(opened.resumeRefused))
        }
        // The terminal measures itself and reports its grid before this
        // call spawns the PTY, and `resize_pty` is a no-op for a tab that
        // has none yet, so that first size is dropped and the PTY keeps
        // the 80x24 it was born with while the grid is much larger.
        const size = handleRef.current?.getSize()
        if (size) {
          IPC.resizePty(tabKey, size.cols, size.rows).catch(() => {})
        }
      }

      open()
        .catch(() => {})
        .finally(() => {
          markOpened(tabKey)
        })
    },
    [tabKey, projectId, tabId, cwd, projectPath],
  )

  const handleData = useCallback(
    (input: string) => {
      IPC.writePty(tabKey, input).catch(() => {})
    },
    [tabKey],
  )

  const handleResize = useCallback(
    (cols: number, rows: number) => {
      IPC.resizePty(tabKey, cols, rows).catch(() => {})
    },
    [tabKey],
  )

  useEffect(() => {
    // pty:exit only fires when the user closed the tab — the backend now
    // respawns automatically when the shell self-exits (typed `exit`,
    // segfault, etc.) and emits pty:respawned instead. So this banner
    // shouldn't actually show up in normal use; kept as a safety net for
    // the rate-limit fallback path.
    const unlistenExit = onPtyExit((id) => {
      if (id === tabKey) handleRef.current?.write('\r\n[Process exited]\r\n')
    })

    const unlistenRespawn = onPtyRespawned((id, cwd) => {
      if (id !== tabKey) return
      // Strip Unicode control characters (Cc category — covers C0/C1) from
      // the path before injecting it into the terminal stream. cwd ultimately
      // comes from a shell-emitted OSC 7 + URL decode, which can produce
      // literal control bytes if a directory name contains `%1B` or
      // similar — without this scrub, opening such a folder would inject
      // arbitrary terminal escapes through the restart banner.
      const safe = cwd?.replace(/\p{Cc}/gu, '?') ?? ''
      const where = safe ? ` in ${safe}` : ''
      // Dim ANSI so the banner reads as system chrome, not shell output.
      handleRef.current?.write(
        `\r\n\x1b[2m[Shell restarted${where}]\x1b[0m\r\n`,
      )
    })

    return () => {
      unlistenExit.then((fn) => fn())
      unlistenRespawn.then((fn) => fn())
      // Do NOT close the pty here. Pty lifetime is tied to the tab's
      // existence in the store. removeTab() calls IPC.closeTab() when
      // the user explicitly closes the tab.
    }
  }, [tabKey])

  return (
    <WTermTerminal
      onReady={handleReady}
      onData={handleData}
      onResize={handleResize}
      isAgent={isAgent}
      isActive={isActive}
      className="h-full min-h-0 w-full"
    />
  )
})
