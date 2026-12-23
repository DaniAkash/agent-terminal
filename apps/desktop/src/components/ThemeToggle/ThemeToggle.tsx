import { useStore } from '@nanostores/react'
import { Monitor, Moon, Sun } from 'lucide-react'
import { STATUS_BAR_BUTTON } from '@/components/StatusBar/status-bar.constants'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { cn } from '@/lib/utils'
import { $theme, setTheme, type Theme } from '@/modules/stores/$theme'

type ThemeOption = {
  value: Theme
  label: string
  icon: typeof Sun
}

const OPTIONS: readonly ThemeOption[] = [
  { value: 'system', label: 'System', icon: Monitor },
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon },
] as const

function getThemeMeta(theme: Theme): ThemeOption {
  // Explicit switch returns ThemeOption unconditionally — avoids the
  // `find() ?? OPTIONS[0]` pattern that returns `T | undefined` under
  // strict index access settings.
  switch (theme) {
    case 'light':
      return OPTIONS[1]
    case 'dark':
      return OPTIONS[2]
    default:
      return OPTIONS[0]
  }
}

export function ThemeToggle() {
  const theme = useStore($theme)
  const meta = getThemeMeta(theme)
  const CurrentIcon = meta.icon

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={(triggerProps) => (
          <button
            type="button"
            {...triggerProps}
            className={cn(STATUS_BAR_BUTTON, triggerProps.className)}
            aria-label="Theme settings"
          >
            <CurrentIcon
              size={12}
              strokeWidth={1.5}
              aria-hidden="true"
              className="shrink-0"
            />
          </button>
        )}
      />

      <DropdownMenuContent
        align="end"
        side="bottom"
        sideOffset={8}
        className="min-w-32"
      >
        <DropdownMenuGroup>
          <DropdownMenuLabel className="text-caption px-1.5 pt-1 pb-0.5 font-medium">
            Theme
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
        </DropdownMenuGroup>
        <DropdownMenuRadioGroup
          value={theme}
          onValueChange={(value) => {
            const next = OPTIONS.find((option) => option.value === value)
            if (next) setTheme(next.value)
          }}
        >
          {OPTIONS.map((option) => {
            const Icon = option.icon
            return (
              <DropdownMenuRadioItem
                key={option.value}
                value={option.value}
                closeOnClick
              >
                <Icon aria-hidden="true" size={14} className="shrink-0" />
                {option.label}
              </DropdownMenuRadioItem>
            )
          })}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
