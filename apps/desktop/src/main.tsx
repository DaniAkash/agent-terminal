import { LucideProvider } from 'lucide-react'
import React from 'react'
import ReactDOM from 'react-dom/client'
import { installPairingApprovalListener } from '@/components/Companion/companion.data'
import { startAgentUsage } from '@/modules/agent-usage/store'
import { IPC } from '@/modules/ipc/commands'
import { installMobileActivityListener } from '@/modules/mobile-activity/mobile-activity'
import { startCwdPersist } from '@/modules/mods/cwd-persist'
import { startModListener } from '@/modules/mods/mod-listener'
import { startResumePersist } from '@/modules/mods/resume-persist'
import { startNotificationsBridge } from '@/modules/notifications/notificationsBridge'
import { syncNotificationsEnabledToBackend } from '@/modules/notifications/preferences'
import { restoreEagerTabs } from '@/modules/resume/restore'
import { installSelectAllGuard } from '@/modules/select-all/select-all-guard'
import { initHomeDir } from '@/modules/stores/$homeDir'
import { initNavigation } from '@/modules/stores/$navigation'
import { $projects } from '@/modules/stores/$projects'
import {
  projectsFromDisk,
  type StoredProject,
} from '@/modules/stores/$projects.helpers'
import { initSidebarViewFromStorage } from '@/modules/stores/$sidebarView'
import { initSidebarVisibleFromStorage } from '@/modules/stores/$sidebarVisible'
import {
  clampSidebarWidthToViewport,
  initSidebarWidthFromStorage,
} from '@/modules/stores/$sidebarWidth'
import { initTabRecencySubscriber } from '@/modules/stores/$tabRecency.init'
import { initThemeFromStorage } from '@/modules/stores/$theme'
import { installWindowDrag } from '@/modules/window-drag/window-drag'
import { installMobileOpsListener } from '@/modules/wss-bridge/mobile-ops'
import { initProjectsSync } from '@/modules/wss-bridge/projects-sync.init'
import { WorkspaceLayout } from '@/screens/workspace/WorkspaceLayout'
import '@wterm/dom/css'
import './index.css'
import '@/components/AgentUsage/agent-usage.css'

// Suppress the webview's Inspect/Reload menu in every app window. Let events
// propagate so the app's own project and tab context menus still work.
const preventBrowserContextMenu = (event: MouseEvent) => event.preventDefault()
document.addEventListener('contextmenu', preventBrowserContextMenu)
const uninstallWindowDrag = installWindowDrag()
const uninstallSelectAllGuard = installSelectAllGuard()
if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    document.removeEventListener('contextmenu', preventBrowserContextMenu)
    uninstallWindowDrag()
    uninstallSelectAllGuard()
  })
}

async function bootstrap() {
  void startAgentUsage()
  await startModListener()

  startCwdPersist()
  startResumePersist()

  try {
    const saved = (await IPC.listProjects()) as StoredProject[]
    if (saved.length > 0) {
      $projects.set(projectsFromDisk(saved))
    }
  } catch {}

  // Tabs marked to come back at launch, now that the tree is live. Not
  // awaited: a dev server starting is not a reason to hold up first paint,
  // and each tab's pty is spawned without a channel, so nothing is waiting
  // for a terminal to exist.
  void restoreEagerTabs()

  // Install the wss:mobile_op listener so any mobile client that fires a
  // CRUD frame (create_tab, rename_project, etc.) has a receiver on the
  // React side. Runs before ReactDOM renders so the listener is live the
  // moment the first WSS connection auth-succeeds.
  await installMobileOpsListener()

  installPairingApprovalListener()
  installMobileActivityListener()

  initNavigation()
  // Not awaited: the sidebar preview shows a full path until it lands and a
  // shortened one afterwards, which is not worth delaying first paint for.
  void initHomeDir()
  initThemeFromStorage()
  initSidebarVisibleFromStorage()
  initSidebarViewFromStorage()
  initSidebarWidthFromStorage()

  // Re-clamp the sidebar on window resize so a width chosen on a wide
  // display cannot strand an oversized sidebar on a smaller one.
  window.addEventListener('resize', clampSidebarWidthToViewport)

  // Recency tracker subscribes to navigation; must run after initNavigation
  // so the first bump captures the project/tab restored from disk.
  initTabRecencySubscriber()

  // Pushes the project tree, merged with $tabMeta and $tabRecency, into the
  // Rust WSS cache for any paired mobile client. Its first push also flips
  // the `hydrated` flag that mobile CRUD is gated on, replacing the inline
  // bootstrap sync that used to run right after listProjects(). Must follow
  // initTabRecencySubscriber so the first push carries the restored MRU.
  initProjectsSync()

  // Notification firing lives entirely in Rust. The bridge just pushes
  // UI state (projects map, active tab, app focus) so the backend can
  // make suppression decisions, plus listens for click events.
  startNotificationsBridge()
  syncNotificationsEnabledToBackend()

  ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
    <React.StrictMode>
      <LucideProvider strokeWidth={1.5}>
        <WorkspaceLayout />
      </LucideProvider>
    </React.StrictMode>,
  )
}

bootstrap()
