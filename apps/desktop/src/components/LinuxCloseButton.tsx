import { getCurrentWindow } from '@tauri-apps/api/window'
import { X } from 'lucide-react'
import { Hint } from '@/components/Hint'
import { isLinux } from '@/modules/platform'

export function LinuxCloseButton() {
  if (!isLinux) return null

  return (
    <Hint label="Close Agent Terminal" side="bottom">
      <button
        type="button"
        aria-label="Close Agent Terminal"
        className="text-tab-fg focus-visible:ring-ring hover:bg-status-error hover:text-background absolute top-1 right-2 z-20 flex h-7 w-8 items-center justify-center rounded-sm transition-colors focus-visible:ring-2 focus-visible:outline-none"
        onClick={() => void getCurrentWindow().close()}
      >
        <X aria-hidden="true" size={16} />
      </button>
    </Hint>
  )
}
