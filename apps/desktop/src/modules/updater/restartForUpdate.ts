import { relaunch } from '@tauri-apps/plugin-process'
import { flushTabWrites } from '@/modules/mods/tab-write-queue'
import { saveProjectsForRestart } from '@/modules/stores/$projects'

export async function restartForUpdate(): Promise<void> {
  flushTabWrites()
  await saveProjectsForRestart()
  await relaunch()
}
