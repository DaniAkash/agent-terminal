import {
  type AgentChildReport,
  childLabel,
  childStatus,
} from '@agent-terminal/core-ui'
import { useStore } from '@nanostores/react'
import { Text, View } from 'react-native'
import { $session } from '@/modules/stores/$session'
import { $tabState } from '@/modules/stores/$tabState'
import { relativeAge } from '@/screens/switcher/switcher.helpers'
import { dotClass, stateTextClass } from '@/screens/tab/tab-status.helpers'
import { type StatusField, sessionStatus } from './status.helpers'

interface StatusSheetProps {
  projectId: string
  /** Composed wire id, which is how both the tree and tab_state key it. */
  tabId: string
}

/** Everything the desktop currently knows about one session. */
export function StatusSheet({ projectId, tabId }: StatusSheetProps) {
  const session = useStore($session)
  const states = useStore($tabState)

  const now = Date.now()
  const project = session.projects.find((p) => p.project_id === projectId)
  const status = sessionStatus(project, tabId, states[tabId], now)

  if (!status) {
    return (
      <View className="bg-surface-raised flex-1 gap-0.5 px-4 pt-4">
        <Text className="text-fg-1 text-body">
          This session is no longer on the desktop
        </Text>
        <Text className="text-fg-3 text-caption">
          It was closed there. Pick another from the session list.
        </Text>
      </View>
    )
  }

  return (
    <View
      collapsable={false}
      className="bg-surface-raised flex-1 gap-4 px-4 pt-4"
    >
      <View className="flex-row items-center gap-2">
        <View
          className={`h-1.5 w-1.5 rounded-full ${dotClass(status.visual)}`}
        />
        <Text
          numberOfLines={1}
          className="text-fg-1 text-title flex-1 font-semibold"
        >
          {status.label}
        </Text>
        <Text className={`text-caption ${stateTextClass(status.visual)}`}>
          {status.state}
        </Text>
      </View>

      <View className="gap-2.5">
        {status.fields.map((field) => (
          <FieldRow key={field.label} field={field} />
        ))}
      </View>

      <SubagentList
        items={status.children}
        overflow={status.childOverflow}
        now={now}
      />
    </View>
  )
}

/**
 * The subagents a session has out, or nothing.
 *
 * Returns null for the empty case itself rather than making the sheet
 * above ask, so the sheet holds one list of rows and no conditionals.
 */
function SubagentList({
  items,
  overflow,
  now,
}: {
  items: AgentChildReport[]
  overflow: number
  now: number
}) {
  if (items.length === 0) return null
  return (
    <View className="border-border gap-2 border-t pt-3">
      <Text className="text-fg-3 text-caption font-medium">Subagents</Text>
      {items.map((child) => (
        <ChildRow key={child.id} child={child} now={now} />
      ))}
      {overflow > 0 && (
        <Text className="text-fg-3 text-caption">+{overflow} more</Text>
      )}
    </View>
  )
}

/** One subagent: what it is called and what it is doing. */
function ChildRow({ child, now }: { child: AgentChildReport; now: number }) {
  return (
    <View className="gap-0.5">
      <Text numberOfLines={1} className="text-fg-1 text-mono-label font-mono">
        {childLabel(child)}
      </Text>
      <Text numberOfLines={1} className="text-fg-3 text-caption">
        {childStatus(child, relativeAge(child.updatedAt, now))}
      </Text>
    </View>
  )
}

function FieldRow({ field }: { field: StatusField }) {
  return (
    <View className="flex-row items-start gap-3">
      <Text className="text-fg-3 text-caption w-24">{field.label}</Text>
      <Text
        className={`text-fg-1 flex-1 ${field.mono ? 'text-mono-label font-mono' : 'text-body'}`}
      >
        {field.value}
      </Text>
    </View>
  )
}
