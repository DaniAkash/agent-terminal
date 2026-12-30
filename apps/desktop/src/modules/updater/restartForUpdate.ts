import { relaunch } from '@tauri-apps/plugin-process'
import { flushTabWrites } from '@/modules/mods/tab-write-queue'
import { saveProjectsForRestart } from '@/modules/stores/$projects'

/**
 * Relaunch into a staged update with every tab's latest state on disk.
 *
 * The next launch restores tabs from what was saved, so a working directory
 * or a resume record still waiting in a tab's debounce would be lost.
 */
export async function restartForUpdate(): Promise<void> {
  flushTabWrites()
  await saveProjectsForRestart()
  await relaunch()
}
