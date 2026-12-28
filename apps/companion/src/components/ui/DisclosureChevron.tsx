import { MOTION } from '@agent-terminal/core-ui'
import Animated, { cubicBezier } from 'react-native-reanimated'
import { Icon } from '@/components/ui/Icon'

const EASE_STANDARD = cubicBezier(...MOTION.easing)

/**
 * A right-pointing chevron that turns down when open, over the desktop's
 * base duration and standard easing, in the desktop's 16px icon slot.
 * A reanimated CSS transition, so it follows the OS reduce-motion setting.
 */
export function DisclosureChevron({ open }: { open: boolean }) {
  return (
    <Animated.View
      className="h-4 w-4 items-center justify-center"
      style={{
        transform: [{ rotate: open ? '90deg' : '0deg' }],
        transitionProperty: 'transform',
        transitionDuration: MOTION.base,
        transitionTimingFunction: EASE_STANDARD,
      }}
    >
      <Icon name="chevron-right" size={12} tone="fg3" />
    </Animated.View>
  )
}
