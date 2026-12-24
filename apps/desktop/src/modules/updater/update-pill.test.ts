import { describe, expect, test } from 'bun:test'
import { updatePillFor } from '@/modules/updater/$updater'

describe('updatePillFor', () => {
  test('a download in progress shows its whole percent', () => {
    expect(
      updatePillFor({ kind: 'downloading', progress: 0.416 }, null),
    ).toEqual({ kind: 'downloading', percent: 42 })
  })

  test('a put-off update comes back once the dialog is closed', () => {
    const deferred = { version: '0.8.1', staged: true }
    expect(updatePillFor({ kind: 'idle' }, deferred)).toEqual({
      kind: 'deferred',
      version: '0.8.1',
      staged: true,
    })
  })

  test('nothing to show when idle with no update put off', () => {
    expect(updatePillFor({ kind: 'idle' }, null)).toBeNull()
  })

  test('the dialog states and manual check results are not pills', () => {
    const deferred = { version: '0.8.1', staged: false }
    expect(
      updatePillFor(
        { kind: 'available', version: '0.8.1', notes: '' },
        deferred,
      ),
    ).toBeNull()
    expect(
      updatePillFor({ kind: 'ready-to-restart', version: '0.8.1' }, deferred),
    ).toBeNull()
    expect(
      updatePillFor({ kind: 'up-to-date', currentVersion: '0.8.0' }, deferred),
    ).toBeNull()
    expect(
      updatePillFor({ kind: 'error', message: 'offline' }, null),
    ).toBeNull()
  })
})
