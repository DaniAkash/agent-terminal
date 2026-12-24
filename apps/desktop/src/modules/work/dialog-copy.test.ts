import { describe, expect, test } from 'bun:test'
import {
  approvalCopy,
  approvalErrorCopy,
  approvalNoticeCopy,
  approvalRemainingCopy,
  revokeCopy,
  revokeErrorCopy,
  tailscaleBadgeCopy,
} from '@/components/Companion/companion.copy'
import {
  updateAvailableCopy,
  updatePillLabel,
  updateReadyCopy,
} from '@/modules/updater/update.copy'
import type { ActiveWork } from '@/modules/work/active-work'
import {
  type DialogCopy,
  interruptCopy,
  interruptErrorCopy,
} from '@/modules/work/interrupt.copy'

const work: ActiveWork = {
  projectId: 'p1',
  projectName: 'control-center',
  tabId: 't1',
  tabLabel: 'release notes',
  reason: 'running',
  detail: 'claude, turn in flight',
}

const dialogs: DialogCopy[] = [
  interruptCopy({ kind: 'quit' }, [work]),
  interruptCopy({ kind: 'restart' }, [work]),
  interruptCopy({ kind: 'close-tab', projectId: 'p1', tabId: 't1' }, [work]),
  interruptCopy({ kind: 'close-tab', projectId: 'p1', tabId: 't1' }, []),
  revokeCopy('Pixel 9'),
  revokeCopy(undefined),
  updateAvailableCopy('0.9.0'),
  updateReadyCopy('0.9.0'),
]

const lines: string[] = [
  interruptErrorCopy({ kind: 'quit' }, new Error('busy')),
  interruptErrorCopy({ kind: 'restart' }, 'busy'),
  revokeErrorCopy(new Error('offline')),
  ...Object.values(approvalCopy('Pixel 9')),
  approvalRemainingCopy(42, false),
  approvalRemainingCopy(0, true),
  ...['contested', 'declined', 'timeout', 'gone'].map(
    (reason) => approvalNoticeCopy(reason) ?? '',
  ),
  approvalErrorCopy(new Error('offline')),
  tailscaleBadgeCopy('desk.tail1234.ts.net').label,
  updatePillLabel({ kind: 'downloading', percent: 40 }),
  updatePillLabel({ kind: 'deferred', version: '0.9.0', staged: true }),
  updatePillLabel({ kind: 'deferred', version: '0.9.0', staged: false }),
]

describe('dialog copy', () => {
  test('no dialog, inline error or pill carries an em or en dash', () => {
    const text = [
      ...dialogs.flatMap((c) => [c.title, c.description, c.cancel, c.confirm]),
      ...lines,
    ]
    for (const line of text) expect(line).not.toMatch(/[\u2013\u2014]/)
  })

  test('the revoke names the device it is about to cut off', () => {
    expect(revokeCopy('Pixel 9').title).toBe('Revoke Pixel 9?')
    expect(revokeCopy(undefined).title).toBe('Revoke this device?')
  })

  test('a failed action reads as something the app could not do', () => {
    expect(interruptErrorCopy({ kind: 'quit' }, 'busy')).toBe(
      "Couldn't quit: busy",
    )
    expect(revokeErrorCopy(new Error('offline'))).toBe(
      "Couldn't revoke: offline",
    )
  })
})

describe('pairing approval copy', () => {
  test('asks the user to compare the code, not the fingerprint', () => {
    const copy = approvalCopy('Pixel 9')
    expect(copy.title).toBe('Pixel 9 wants to pair')
    expect(copy.description).toContain('code')
    expect(copy.description).not.toContain('fingerprint')
  })

  test('every ending that puts a new code on screen says why', () => {
    for (const reason of ['contested', 'declined', 'timeout', 'gone']) {
      expect(approvalNoticeCopy(reason)).not.toBeNull()
    }
    expect(approvalNoticeCopy('paired')).toBeNull()
    expect(approvalNoticeCopy('canceled')).toBeNull()
  })
})
