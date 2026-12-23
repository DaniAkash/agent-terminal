import { useStore } from '@nanostores/react'
import {
  Download,
  FolderOpen,
  GitBranch,
  MemoryStick,
  Plug,
  Sparkles,
  Timer,
  Upload,
} from 'lucide-react'
import type React from 'react'
import { parseModelFlag } from '@/components/agent.helpers'
import { PrItem } from '@/components/StatusBar/PrItem'
import { StatusBarDivider } from '@/components/StatusBar/StatusBarDivider'
import { UpdatePill } from '@/components/StatusBar/UpdatePill'
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { FOCUS_RING } from '@/lib/focus-ring'
import { cn } from '@/lib/utils'
import { $activeProjectId, $activeTabId } from '@/modules/stores/$navigation'
import {
  $tabMeta,
  type GitInfo,
  type ProcessInfo,
} from '@/modules/stores/$tabMeta'
import { $updatePill } from '@/modules/updater/$updater'
import { cwdBasename, makeTabKey } from '@/screens/workspace/workspace.helpers'

/* ---------------------------------------------------------------------------
 * StatusBarRight: the active tab's session, then a divider and the update
 * pill and folder.
 *
 * Process readouts show for any tab with live process data (the gate is
 * `proc`, not the tab type); a tab without it shows its status word. Git
 * branch, PR and folder show whenever they are known.
 *
 * Shrink order when the window narrows: the PR title gives way first, then
 * the model, memory and pid. Flex shrinks in proportion to each item's
 * factor, so the steep factors below make that order near enough strict.
 * -------------------------------------------------------------------------*/

/**
 * Formats a memory value from kilobytes to a human-readable string.
 *   < 1 MB  → "NKB"
 *   < 1 GB  → "NMB"
 *   >= 1 GB → "N.NGB"   (rare for a terminal process but handled)
 */
function formatMemory(kb: number): string {
  if (kb < 1024) return `${kb}KB`
  const mb = kb / 1024
  if (mb < 1024) return `${Math.round(mb)}MB`
  return `${(mb / 1024).toFixed(1)}GB`
}

/**
 * Builds the list of items shown when the tab has live process data.
 * Extracted to keep StatusBarRight's cognitive complexity under the lint limit.
 *
 * Always includes: name, pid, elapsed (Timer icon), memory (MemoryStick icon).
 * Conditionally includes: ports (Plug icon), model (Sparkles icon).
 */
function buildProcItems(
  proc: ProcessInfo,
  ports: number[],
  model: string | null,
): React.ReactNode[] {
  const items: React.ReactNode[] = [
    <span key="name" className="shrink-0 font-mono">
      {proc.name}
    </span>,
    <span key="pid" className="text-fg-3 min-w-0 shrink truncate font-mono">
      {proc.pid}
    </span>,
    <span key="elapsed" className="flex shrink-0 items-center gap-1 font-mono">
      <Timer
        aria-hidden="true"
        size={10}
        strokeWidth={1.5}
        className="shrink-0 opacity-50"
      />
      {proc.elapsedTime}
    </span>,
    <span
      key="mem"
      className="flex min-w-0 shrink-10 items-center gap-1 overflow-hidden font-mono"
    >
      <MemoryStick
        aria-hidden="true"
        size={10}
        strokeWidth={1.5}
        className="shrink-0 opacity-50"
      />
      <span className="truncate">{formatMemory(proc.memoryKb)}</span>
    </span>,
  ]

  if (ports.length > 0) {
    items.push(
      <span
        key="ports"
        className="text-primary flex shrink-0 items-center gap-1 font-mono"
      >
        <Plug
          aria-hidden="true"
          size={10}
          strokeWidth={1.5}
          className="shrink-0"
        />
        {ports.map((p) => `:${p}`).join(' ')}
      </span>,
    )
  }

  if (model) {
    items.push(
      <span
        key="model"
        className="text-fg-3 flex min-w-0 shrink-100 items-center gap-1 overflow-hidden font-mono"
      >
        <Sparkles
          aria-hidden="true"
          size={10}
          strokeWidth={1.5}
          className="shrink-0"
        />
        <span className="truncate">{model}</span>
      </span>,
    )
  }

  return items
}

/**
 * Renders the git branch item with individual icons for each sync signal.
 *
 *   GitBranch icon + branch name
 *   ● (dim dot) if there are uncommitted local changes
 *   Upload icon + N if N commits ahead of remote (push needed)
 *   Download icon + N if N commits behind remote (pull needed)
 *
 * All signals are grouped inside a single flex span so they separate from
 * adjacent items with one dot, not multiple dots.
 */
function GitItem({ git }: { git: GitInfo }) {
  return (
    <span className="text-primary flex shrink-0 items-center gap-1 font-mono">
      <GitBranch
        aria-hidden="true"
        size={10}
        strokeWidth={1.5}
        className="shrink-0"
      />
      {git.branch}
      {git.isDirty && (
        // Decorative dot signals uncommitted changes — replaces the old "*" suffix.
        <span aria-hidden="true" className="opacity-70">
          ●
        </span>
      )}
      {git.aheadBy > 0 && (
        // Upload icon: commits ahead of remote — a push is needed.
        <span className="flex items-center gap-0.5">
          <Upload
            aria-hidden="true"
            size={10}
            strokeWidth={1.5}
            className="shrink-0"
          />
          {git.aheadBy}
        </span>
      )}
      {git.behindBy > 0 && (
        // Download icon: commits behind remote — a pull is needed.
        <span className="flex items-center gap-0.5">
          <Download
            aria-hidden="true"
            size={10}
            strokeWidth={1.5}
            className="shrink-0"
          />
          {git.behindBy}
        </span>
      )}
    </span>
  )
}

export function StatusBarRight() {
  const allTabMeta = useStore($tabMeta)
  const activeProjectId = useStore($activeProjectId)
  const activeTabIds = useStore($activeTabId)

  const activeTabId = activeTabIds[activeProjectId] ?? ''
  const meta = activeTabId
    ? allTabMeta[makeTabKey(activeProjectId, activeTabId)]
    : undefined

  if (!meta) return <StatusBarEnd divided={false} />

  const { status, agentCmd, processes, listeningPorts, cwd, git } = meta

  const items: React.ReactNode[] = []

  const proc = processes?.[0]
  if (proc) {
    const model = parseModelFlag(agentCmd)
    const ports = listeningPorts ?? []
    items.push(...buildProcItems(proc, ports, model))
  } else if (status !== 'idle' && !meta.nestedShellIdle) {
    const statusColor: Record<string, string> = {
      running: 'text-status-running-text',
      done: 'text-status-done-text',
      error: 'text-status-error-text',
    }
    const label: Record<string, string> = {
      running: 'running',
      done: 'done',
      error: 'error',
    }
    if (label[status]) {
      items.push(
        <span
          key="status"
          className={cn('shrink-0 font-mono', statusColor[status])}
        >
          {label[status]}
        </span>,
      )
    }
  }

  if (git?.branch) {
    items.push(<GitItem key="git" git={git} />)
  }

  if (git?.pr) {
    items.push(<PrItem key="pr" git={git} />)
  }

  return (
    <>
      {items.length > 0 && (
        <div className="flex min-w-0 shrink items-center gap-2 overflow-hidden px-2">
          {items}
        </div>
      )}
      <StatusBarEnd cwd={cwd} divided={items.length > 0} />
    </>
  )
}

/** The update pill and the folder: the right edge, which never shrinks. */
function StatusBarEnd({ cwd, divided }: { cwd?: string; divided: boolean }) {
  const pill = useStore($updatePill)
  if (!cwd && !pill) return null
  return (
    <>
      {divided && <StatusBarDivider />}
      <div className="flex shrink-0 items-center gap-2 px-2">
        {pill && <UpdatePill pill={pill} />}
        {cwd && (
          <TooltipProvider>
            <Tooltip>
              <TooltipTrigger
                className={cn(
                  'text-mono-caption flex cursor-default appearance-none items-center gap-1 rounded-xs border-0 bg-transparent p-0 font-mono text-inherit',
                  FOCUS_RING,
                )}
              >
                <FolderOpen
                  aria-hidden="true"
                  size={10}
                  strokeWidth={1.5}
                  className="shrink-0 opacity-60"
                />
                {cwdBasename(cwd)}
              </TooltipTrigger>
              <TooltipContent side="top">{cwd}</TooltipContent>
            </Tooltip>
          </TooltipProvider>
        )}
      </div>
    </>
  )
}
