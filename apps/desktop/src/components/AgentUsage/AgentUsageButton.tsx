import { PreviewCard } from '@base-ui/react/preview-card'
import { useStore } from '@nanostores/react'
import { Gauge } from 'lucide-react'
import { useState } from 'react'
import { STATUS_BAR_BUTTON } from '@/components/StatusBar/status-bar.constants'
import {
  noReadingText,
  primaryReading,
  readingText,
} from '@/modules/agent-usage/helpers'
import { $agentUsage, openAgentUsage } from '@/modules/agent-usage/store'
import { $activeUsageProviderId } from '@/modules/agent-usage/terminal-context'
import { AgentUsageDialog } from './AgentUsageDialog'
import { AgentUsageHover } from './AgentUsageHover'

export function AgentUsageButton() {
  const { snapshot, open } = useStore($agentUsage)
  const activeProviderId = useStore($activeUsageProviderId)
  const [hoverOpen, setHoverOpen] = useState(false)
  const reading = primaryReading(snapshot, undefined, activeProviderId)
  const activeProvider = snapshot?.providers.find(
    (provider) => provider.id === activeProviderId,
  )
  const label = reading
    ? `${reading.provider.name} · ${readingText(reading.window)}`
    : activeProviderId
      ? `${activeProvider?.name ?? activeProviderId} · ${activeProvider ? noReadingText(activeProvider) : 'Not reported'}`
      : 'Usage limits'
  return (
    <>
      <PreviewCard.Root
        open={hoverOpen && !open}
        onOpenChange={(next) => setHoverOpen(next && !open)}
      >
        <PreviewCard.Trigger
          render={<button type="button" />}
          delay={200}
          closeDelay={200}
          onClick={() => {
            setHoverOpen(false)
            openAgentUsage()
          }}
          className={STATUS_BAR_BUTTON}
          aria-label={`Open usage limits, ${label}`}
        >
          <Gauge
            size={10}
            strokeWidth={1.5}
            aria-hidden="true"
            className="shrink-0"
          />
          <span className="max-w-56 truncate tabular-nums">{label}</span>
        </PreviewCard.Trigger>
        <PreviewCard.Portal>
          <PreviewCard.Positioner
            side="top"
            align="start"
            sideOffset={8}
            collisionPadding={12}
            className="z-50"
          >
            <PreviewCard.Popup className="agent-usage-hover-popup flex outline-none">
              <AgentUsageHover
                snapshot={snapshot}
                priorityProviderId={activeProviderId}
              />
            </PreviewCard.Popup>
          </PreviewCard.Positioner>
        </PreviewCard.Portal>
      </PreviewCard.Root>
      <AgentUsageDialog priorityProviderId={activeProviderId} />
    </>
  )
}
