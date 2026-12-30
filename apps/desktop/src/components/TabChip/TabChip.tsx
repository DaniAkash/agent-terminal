import { resolveTabIcons } from '@agent-terminal/core-ui'
import { useStore } from '@nanostores/react'
import { tabVisualInput } from '@/components/agent.helpers'
import { TabStatusIcon } from '@/components/TabStatusIcon'
import { $tabMeta } from '@/modules/stores/$tabMeta'

/**
 * Density tokens map to icon sizes. Kept named so surfaces signal intent
 * ("this is the dense sidebar variant") rather than hard-coding pixel
 * values that drift over time. Both densities are 14px today; the
 * indirection is deliberate so surface-specific bumps happen in one spot.
 */
const SIZE_BY_DENSITY = {
  compact: 14, // Sidebar list row and title strip
  comfortable: 14, // Command bar / TabSwitcher row
} as const
export type TabChipDensity = keyof typeof SIZE_BY_DENSITY

type Props = {
  tabId: string
  density?: TabChipDensity
  active?: boolean
}

/**
 * A tab's status icon: the agent mark with its badge, or the shell dot.
 *
 * This is the single subscription point: it reads `$tabMeta[tabId]`,
 * derives the whole visual once through the shared package, and hands
 * the result down, so the parts of one icon cannot disagree. The 🤘
 * full-permissions badge is not part of it: only sidebar rows show that,
 * at their trailing edge, from the same derived visual.
 */
export function TabChip({ tabId, density = 'compact', active = false }: Props) {
  const allMeta = useStore($tabMeta)
  const { visual, program } = resolveTabIcons(
    tabVisualInput(allMeta[tabId], active),
    Date.now(),
  )

  return (
    <span className="inline-flex items-center">
      <TabStatusIcon
        visual={visual}
        program={program}
        size={SIZE_BY_DENSITY[density]}
      />
    </span>
  )
}
