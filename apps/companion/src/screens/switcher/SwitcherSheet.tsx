import type { SessionNode } from '@agent-terminal/core-ui'
import { useActionSheet } from '@expo/react-native-action-sheet'
import { useState } from 'react'
import {
  FlatList,
  type ListRenderItemInfo,
  Pressable,
  Text,
  View,
} from 'react-native'
import { Icon } from '@/components/ui/Icon'
import { NewProjectSheet } from '@/screens/projects/NewProjectSheet'
import { NewTabSheet } from '@/screens/projects/NewTabSheet'
import { SwitcherChildRowItem, SwitcherRowItem } from './SwitcherRow'
import { SwitcherViewToggle } from './SwitcherViewToggle'
import { useSwitcherData } from './switcher.data'
import { type SwitcherItem, switcherItemKey } from './switcher.list'
import { WorkspaceHeader } from './WorkspaceHeader'

interface SwitcherSheetProps {
  /** Composed id of the session on screen behind the sheet, if any. */
  currentKey?: string | undefined
}

/**
 * The session list, reached by swiping up from the key rows, by the more
 * key, or by tapping the session bar.
 *
 * Two views, the same two the desktop sidebar has, built from the same
 * ordering: the workspace tree, or the flat recency list. A turn waiting
 * on an answer is marked by its glyph rather than by a section of its
 * own, which means it stays visible in both views instead of only in the
 * one that sorted it to the top.
 */
export function SwitcherSheet({ currentKey }: SwitcherSheetProps) {
  const {
    items,
    view,
    now,
    setView,
    toggle,
    isCollapsed,
    deviceName,
    open,
    openDesktops,
    openNotifications,
    openDetails,
    openWorkspace,
  } = useSwitcherData(currentKey)
  const { showActionSheetWithOptions } = useActionSheet()
  const [showNewProject, setShowNewProject] = useState(false)
  // Presented here rather than by routing to the workspace editor, which
  // holds a new-tab button of its own: the header's plus says "New tab
  // in <project>", and the editor is a different screen needing
  // a second tap. A Modal, so it nests inside this form sheet, which a
  // second sheet route could not do on Android.
  const [newSessionIn, setNewSessionIn] = useState<string | null>(null)

  function openRowMenu(node: SessionNode) {
    showActionSheetWithOptions(
      {
        options: ['Session details', `Edit ${node.projectName}`, 'Cancel'],
        cancelButtonIndex: 2,
        title: node.label,
      },
      (index?: number) => {
        if (index === 0) openDetails(node)
        else if (index === 1) openWorkspace(node.projectId)
      },
    )
  }

  function renderRow({ item }: ListRenderItemInfo<SwitcherItem>) {
    return (
      <SwitcherItemRow
        item={item}
        now={now}
        onOpen={open}
        onMenu={openRowMenu}
        onDetails={openDetails}
        onToggle={toggle}
        isCollapsed={isCollapsed}
        onNewSession={setNewSessionIn}
      />
    )
  }

  // collapsable={false} is load-bearing. React Native flattens a view that
  // only groups children, which hoists them into the screen wrapper and
  // loses this flex container: inside a detent-sized sheet the content then
  // lays out below the visible area at zero height, so every row mounts and
  // nothing paints.
  return (
    <View collapsable={false} className="bg-surface-0 flex-1">
      <FlatList
        data={items}
        keyExtractor={switcherItemKey}
        // flex is load-bearing, not cosmetic. Without it the list has no
        // definite height inside the sheet's detent-sized container: it
        // lays out at zero height below the visible area, so every row
        // mounts and nothing paints.
        style={{ flex: 1 }}
        contentContainerStyle={{ paddingHorizontal: 8, paddingBottom: 32 }}
        // The title row rides inside the list rather than beside it. As a
        // sibling it ended up overlapping the first heading: the sheet
        // sizes itself to its detent, and the list did not lay out below
        // the header inside that.
        ListHeaderComponent={
          <View className="gap-2 px-2 pt-3 pb-1">
            <View className="flex-row items-center justify-between">
              {/* The bell sits beside the title, not beside the desktop
                  chip on the right. iOS draws the form sheet's grabber
                  across the centre of this row and its touch target is
                  wider than it looks: a control there is visible but
                  unreachable, and the tap drags the sheet instead. */}
              <View className="flex-row items-center gap-2">
                <Text className="text-fg-1 text-title font-semibold">
                  Sessions
                </Text>
                <Pressable
                  onPress={openNotifications}
                  accessibilityRole="button"
                  accessibilityLabel="Notification settings"
                  hitSlop={8}
                  className="active:bg-pressed h-7 w-7 items-center justify-center rounded-sm"
                >
                  <Icon name="bell" size={14} />
                </Pressable>
              </View>
              <View className="flex-row items-center gap-1.5">
                <Pressable
                  onPress={openDesktops}
                  accessibilityRole="button"
                  accessibilityLabel={`Connected to ${deviceName ?? 'a desktop'}. Switch desktop.`}
                  hitSlop={{ top: 6, bottom: 6 }}
                  className="border-border active:bg-pressed h-8 flex-row items-center gap-1.5 rounded-sm border px-2.5"
                >
                  <View className="bg-status-running h-1.5 w-1.5 rounded-full" />
                  <Text numberOfLines={1} className="text-fg-1 text-label">
                    {deviceName ?? 'desktop'}
                  </Text>
                  <Icon name="chevron-down" size={12} tone="fg3" />
                </Pressable>
              </View>
            </View>
            <SwitcherViewToggle view={view} onChange={setView} />
          </View>
        }
        renderItem={renderRow}
        ListFooterComponent={
          <Pressable
            onPress={() => setShowNewProject(true)}
            accessibilityRole="button"
            className="active:bg-pressed mt-2 min-h-11 flex-row items-center gap-2 rounded-sm pl-1"
          >
            <View className="h-4 w-4 items-center justify-center">
              <Icon name="plus" size={12} />
            </View>
            <Text className="text-fg-2 text-body">New project</Text>
          </Pressable>
        }
      />
      <NewProjectSheet
        visible={showNewProject}
        onDismiss={() => setShowNewProject(false)}
      />
      <NewTabSheet
        projectId={newSessionIn}
        onDismiss={() => setNewSessionIn(null)}
      />
    </View>
  )
}

/** One row, dispatched on which kind of item the flattened list holds. */
function SwitcherItemRow({
  item,
  now,
  onOpen,
  onMenu,
  onDetails,
  onToggle,
  isCollapsed,
  onNewSession,
}: {
  item: SwitcherItem
  now: number
  onOpen: (node: SessionNode) => void
  onMenu: (node: SessionNode) => void
  onDetails: (node: SessionNode) => void
  onToggle: (
    group: Extract<SwitcherItem, { type: 'workspace' }>['group'],
  ) => void
  isCollapsed: (
    group: Extract<SwitcherItem, { type: 'workspace' }>['group'],
  ) => boolean
  onNewSession: (projectId: string) => void
}) {
  if (item.type === 'empty') {
    return (
      // Left-aligned at the rows' label column, as the desktop sidebar's
      // empty lines are.
      <View className="gap-0.5 pt-3 pb-1 pl-7">
        <Text className="text-fg-2 text-body">No tabs on this desktop yet</Text>
        <Text className="text-fg-3 text-caption">
          Add a project below to open its first tab.
        </Text>
      </View>
    )
  }

  if (item.type === 'workspace') {
    return (
      <WorkspaceHeader
        group={item.group}
        collapsed={isCollapsed(item.group)}
        onToggle={() => onToggle(item.group)}
        onNewSession={() => onNewSession(item.group.projectId)}
      />
    )
  }

  if (item.type === 'child') {
    return (
      <SwitcherChildRowItem
        parent={item.parent}
        child={item.child}
        now={now}
        onPress={() => onOpen(item.parent)}
      />
    )
  }

  return (
    <SwitcherRowItem
      node={item.node}
      now={now}
      variant={item.variant}
      onPress={() => onOpen(item.node)}
      // The long press goes straight to the detail sheet rather than to the
      // menu the button opens. A gesture that takes a beat to complete
      // should land on the thing you were reaching for, and the menu stays
      // one tap away on the control that advertises it.
      onLongPress={() => onDetails(item.node)}
      onMenu={() => onMenu(item.node)}
    />
  )
}
