import type { LucideIcon } from 'lucide-react-native'
import ArrowDown from 'lucide-react-native/icons/arrow-down'
import ArrowLeft from 'lucide-react-native/icons/arrow-left'
import ArrowRight from 'lucide-react-native/icons/arrow-right'
import ArrowUp from 'lucide-react-native/icons/arrow-up'
import Bell from 'lucide-react-native/icons/bell'
import ChevronDown from 'lucide-react-native/icons/chevron-down'
import ChevronRight from 'lucide-react-native/icons/chevron-right'
import ChevronUp from 'lucide-react-native/icons/chevron-up'
import CircleX from 'lucide-react-native/icons/circle-x'
import EllipsisVertical from 'lucide-react-native/icons/ellipsis-vertical'
import GripVertical from 'lucide-react-native/icons/grip-vertical'
import Plus from 'lucide-react-native/icons/plus'
import QrCode from 'lucide-react-native/icons/qr-code'
import Sparkles from 'lucide-react-native/icons/sparkles'
import type { Palette } from '@/modules/theme/palette'
import { usePalette } from '@/modules/theme/theme.hooks'

/**
 * The icons the app draws, imported one file each: the package index
 * re-exports every Lucide icon, and Metro bundles whatever is imported.
 */
const ICONS = {
  'arrow-down': ArrowDown,
  'arrow-left': ArrowLeft,
  'arrow-right': ArrowRight,
  'arrow-up': ArrowUp,
  bell: Bell,
  'chevron-down': ChevronDown,
  'chevron-right': ChevronRight,
  'chevron-up': ChevronUp,
  'circle-x': CircleX,
  'ellipsis-vertical': EllipsisVertical,
  'grip-vertical': GripVertical,
  plus: Plus,
  'qr-code': QrCode,
  sparkles: Sparkles,
} as const satisfies Record<string, LucideIcon>

/**
 * The tints an icon is allowed to take, named for the role, so a caller
 * picks an intent and the mapping to a token stays in one place. fg2 is
 * the desktop's resting icon tone.
 */
const TONES = {
  fg1: 'fg1',
  fg2: 'fg2',
  fg3: 'fg3',
  /** On a primary-filled surface, where the text tones would vanish. */
  inverted: 'primaryForeground',
  primary: 'primary',
  running: 'running',
  awaiting: 'awaiting',
  error: 'error',
} as const satisfies Record<string, keyof Palette>

type IconTone = keyof typeof TONES
export type IconName = keyof typeof ICONS

/** The desktop draws every Lucide icon at this stroke (its LucideProvider). */
const STROKE_WIDTH = 1.5

interface IconProps {
  name: IconName
  size?: number
  tone?: IconTone
  /**
   * Spoken name, for an icon that is the only content of its control.
   * Left off, the icon is hidden from the screen reader, which is right
   * whenever the surrounding pressable is already labelled: an icon
   * announced inside a labelled control is read twice.
   */
  label?: string
}

/**
 * Lucide, the set the desktop imports from `lucide-react`, drawn as SVG so
 * the stroke can match the desktop's 1.5 rather than an icon font's fixed
 * weight. The tint is a prop because the SVG cannot read a class.
 */
export function Icon({ name, size = 14, tone = 'fg2', label }: IconProps) {
  const palette = usePalette()
  const Glyph = ICONS[name]
  return (
    <Glyph
      size={size}
      color={palette[TONES[tone]]}
      strokeWidth={STROKE_WIDTH}
      {...(label === undefined
        ? { accessible: false, importantForAccessibility: 'no' as const }
        : { accessible: true, accessibilityLabel: label })}
    />
  )
}
