import { Pressable, Text, View } from 'react-native'
import { Icon, type IconName } from '@/components/ui/Icon'

type ButtonVariant = 'primary' | 'outline' | 'ghost' | 'destructive'

const SURFACE: Record<ButtonVariant, string> = {
  primary: 'bg-primary active:opacity-85',
  outline: 'border-border bg-surface-0 active:bg-pressed border',
  ghost: 'active:bg-pressed',
  destructive: 'bg-destructive active:opacity-85',
}

const LABEL: Record<ButtonVariant, string> = {
  primary: 'text-primary-foreground',
  outline: 'text-fg-1',
  ghost: 'text-fg-2',
  // The desktop's filled destructive: white on light, near-black on dark.
  destructive: 'text-background',
}

const ICON_TONE = {
  primary: 'inverted',
  outline: 'fg2',
  ghost: 'fg2',
  destructive: 'inverted',
} as const

const SIZE = {
  default: { box: 'h-11 px-4', text: 'text-body', hitSlop: undefined },
  small: {
    box: 'h-8 px-2.5',
    text: 'text-label',
    hitSlop: { top: 6, bottom: 6 },
  },
} as const

interface ButtonProps {
  label: string
  onPress: () => void
  variant?: ButtonVariant
  /** Small is the desktop's 32px control, for headers; the default is 44pt. */
  size?: 'default' | 'small'
  icon?: IconName
  disabled?: boolean
  accessibilityLabel?: string
}

/** The desktop's button variants at touch size: 44pt tall, 6px corners. */
export function Button({
  label,
  onPress,
  variant = 'primary',
  size = 'default',
  icon,
  disabled = false,
  accessibilityLabel,
}: ButtonProps) {
  const sized = SIZE[size]
  const dim = disabled ? 'opacity-50' : ''
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled }}
      hitSlop={sized.hitSlop}
      className={`items-center justify-center rounded-sm ${sized.box} ${SURFACE[variant]} ${dim}`}
    >
      <View className="flex-row items-center gap-1.5">
        {icon && <Icon name={icon} size={14} tone={ICON_TONE[variant]} />}
        <Text className={`font-medium ${sized.text} ${LABEL[variant]}`}>
          {label}
        </Text>
      </View>
    </Pressable>
  )
}
