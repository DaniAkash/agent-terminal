import { useStore } from '@nanostores/react'
import { RefreshCw } from 'lucide-react'
import { useEffect, useReducer } from 'react'
import { DIALOG_WIDTH } from '@/components/DialogFrame/dialog-frame.constants'
import { SegmentedControl } from '@/components/SegmentedControl'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { FOCUS_RING } from '@/lib/focus-ring'
import { SELECTABLE_TEXT } from '@/lib/selectable'
import { cn } from '@/lib/utils'
import {
  $agentUsage,
  refreshAgentUsage,
  startAgentUsage,
} from '@/modules/agent-usage/store'
import { AgentUsageMeters } from './AgentUsageMeters'
import { AgentUsageSettings } from './AgentUsageSettings'

const VIEWS = [
  { value: 'usage', label: 'Usage' },
  { value: 'settings', label: 'Settings' },
] as const

export function AgentUsageDialog({
  priorityProviderId,
}: {
  priorityProviderId?: string | null
}) {
  const { open, view, snapshot, loading, saving, error } = useStore($agentUsage)
  const [, tick] = useReducer((n: number) => n + 1, 0)
  useEffect(() => {
    if (!open) return
    const interval = window.setInterval(tick, 30_000)
    return () => window.clearInterval(interval)
  }, [open])
  const problem = error ?? snapshot?.settingsError
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => $agentUsage.setKey('open', next)}
    >
      <DialogContent
        className={cn(
          'agent-usage-surface flex max-h-[min(760px,calc(100dvh-2rem))] w-[calc(100%-2rem)] flex-col gap-0 overflow-hidden p-0',
          DIALOG_WIDTH.wide,
        )}
      >
        {/* Right padding clears the dialog's close button. */}
        <div className="border-border flex shrink-0 flex-wrap items-center justify-between gap-3 border-b py-4 pr-14 pl-5">
          <DialogTitle>Usage limits</DialogTitle>
          <div className="flex flex-wrap items-center gap-3">
            <SegmentedControl
              options={VIEWS}
              value={view}
              onChange={(next) => $agentUsage.setKey('view', next)}
            />
            <Button
              size="sm"
              variant="ghost"
              className="text-muted-foreground text-label h-7 gap-1.5"
              disabled={
                loading ||
                saving ||
                !snapshot?.preferences.enabled ||
                snapshot.refreshing ||
                snapshot.preferences.providers.length === 0
              }
              onClick={() => void refreshAgentUsage()}
            >
              <RefreshCw
                size={12}
                aria-hidden="true"
                className={cn(
                  snapshot?.refreshing && 'motion-safe:animate-spin',
                )}
              />
              {snapshot?.refreshing ? 'Refreshing…' : 'Refresh'}
            </Button>
          </div>
        </div>
        {problem && (
          <div
            role="alert"
            className={cn(
              'border-border/60 bg-muted/50 text-destructive text-label shrink-0 border-b px-5 py-3 leading-relaxed',
              SELECTABLE_TEXT,
            )}
          >
            {problem}
            {!snapshot && (
              <button
                type="button"
                className={cn('ml-2 rounded-xs underline', FOCUS_RING)}
                onClick={() => void startAgentUsage()}
              >
                Retry
              </button>
            )}
          </div>
        )}
        <div
          className="min-h-0 overflow-y-auto px-5"
          aria-busy={loading || saving}
        >
          {loading && (
            <p className="text-muted-foreground text-label py-8 text-center">
              Loading usage limits…
            </p>
          )}
          {snapshot &&
            (view === 'settings' ? (
              <AgentUsageSettings snapshot={snapshot} />
            ) : (
              <AgentUsageMeters
                snapshot={snapshot}
                priorityProviderId={priorityProviderId}
              />
            ))}
        </div>
        <div className="border-border/60 text-muted-foreground text-caption flex shrink-0 items-center justify-between border-t px-5 py-2.5">
          <span>
            {snapshot?.preferences.providers.length ?? 0} providers selected
          </span>
          <span aria-live="polite">
            {saving
              ? 'Saving…'
              : 'Limits are per account and include other devices'}
          </span>
        </div>
      </DialogContent>
    </Dialog>
  )
}
