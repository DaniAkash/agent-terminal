import { mock } from 'bun:test'

// Mocked before the imports below: the real plugin calls Tauri commands
// that do not exist in the test runtime.
type MockUpdate = {
  version: string
  body: string | null
  downloadAndInstall?: () => Promise<void>
}
const mockCheck = mock<
  (options?: { target: string }) => Promise<MockUpdate | null>
>(() => Promise.resolve(null))

mock.module('@tauri-apps/plugin-updater', () => ({
  check: mockCheck,
}))

import { beforeEach, describe, expect, test } from 'bun:test'
import {
  $deferredUpdate,
  $updater,
  deferUpdate,
  resumeDeferredUpdate,
} from '@/modules/updater/$updater'
import { checkForUpdate } from '@/modules/updater/checkForUpdate'
import { installUpdate } from '@/modules/updater/installUpdate'
import { linuxDownloadCopy } from '@/modules/updater/update.copy'

beforeEach(() => {
  $updater.set({ kind: 'idle' })
  $deferredUpdate.set(null)
  mockCheck.mockReset()
})

/* ---------------------------------------------------------------------------
 * Delivery: in-app installs update themselves, the rest open a download
 * -------------------------------------------------------------------------*/
describe('update delivery', () => {
  test('an in-app install lets the plugin pick its own feed entry', async () => {
    mockCheck.mockResolvedValue({ version: '1.2.3', body: null })

    await checkForUpdate({ delivery: 'in-app' })

    expect(mockCheck).toHaveBeenCalledWith()
    expect($updater.get()).toEqual({
      kind: 'available',
      version: '1.2.3',
      notes: '',
    })
  })

  test.each(['appimage', 'deb', 'rpm', 'snap', 'release-page'] as const)(
    'a %s install reads the AppImage entry, keeps the download through Later, and never installs',
    async (download) => {
      const downloadAndInstall = mock(() => Promise.resolve())
      mockCheck.mockResolvedValue({
        version: '1.2.3',
        body: null,
        downloadAndInstall,
      })

      await checkForUpdate({ delivery: download })
      expect(mockCheck).toHaveBeenCalledWith({
        target: 'linux-x86_64-appimage',
      })

      deferUpdate('1.2.3', false)
      resumeDeferredUpdate()
      expect($updater.get()).toEqual({
        kind: 'available',
        version: '1.2.3',
        notes: '',
        download,
      })

      await installUpdate()
      expect(mockCheck).toHaveBeenCalledTimes(1)
      expect(downloadAndInstall).not.toHaveBeenCalled()
    },
  )

  test.each([
    ['appimage', '/download/v1.2.3/agent-terminal-amd64.AppImage'],
    ['deb', '/download/v1.2.3/agent-terminal-amd64.deb'],
    ['rpm', '/download/v1.2.3/agent-terminal-x86_64.rpm'],
    ['snap', '/download/v1.2.3/agent-terminal-amd64.snap'],
    ['release-page', '/tag/v1.2.3'],
  ] as const)(
    'a %s install is sent to the offered version, not to "latest"',
    (download, path) => {
      expect(linuxDownloadCopy('1.2.3', download).url).toBe(
        `https://github.com/DaniAkash/agent-terminal/releases${path}`,
      )
    },
  )
})
