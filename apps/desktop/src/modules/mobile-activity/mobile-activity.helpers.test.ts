import { describe, expect, test } from 'bun:test'
import {
  allDevices,
  devicesInProject,
  devicesOnTab,
  presenceOfDevice,
} from './mobile-activity.helpers'
import type { MobileSubscriberInfo } from './mobile-activity.types'

function phone(
  connection_id: number,
  device_id: string | null,
  status: MobileSubscriberInfo['status'] = 'online',
): MobileSubscriberInfo {
  return {
    connection_id,
    device_id,
    device_name: `Phone ${connection_id}`,
    platform: 'ios',
    model: null,
    peer_ip: '192.168.1.20',
    status,
    last_active_at: 0,
  }
}

describe('phone presence on tabs', () => {
  test('a tab finds its phones under its runtime key, also after a move', () => {
    const tabs = { 'a:shell': [phone(1, 'd1')] }
    // `shell` moved from `a` to `b` as `shell-1a2b`; its terminal still
    // runs under `a:shell`.
    const moved = { id: 'shell-1a2b', runtimeKey: 'a:shell' }
    expect(devicesOnTab(tabs, 'b', moved)).toHaveLength(1)
    expect(devicesOnTab(tabs, 'b', { id: 'shell' })).toHaveLength(0)
  })

  test('a project counts each phone once across its tabs', () => {
    const tabs = {
      'a:t1': [phone(1, 'd1', 'idle')],
      'a:t2': [phone(1, 'd1', 'online'), phone(2, 'd2')],
    }
    const project = { id: 'a', tabs: [{ id: 't1' }, { id: 't2' }] }
    const devices = devicesInProject(tabs, project)
    expect(devices.map((d) => d.device_id).sort()).toEqual(['d1', 'd2'])
    expect(devices.find((d) => d.device_id === 'd1')?.status).toBe('online')
  })

  test('phones without a device record are told apart by connection', () => {
    const tabs = { 'a:t1': [phone(1, null), phone(2, null)] }
    expect(allDevices(tabs)).toHaveLength(2)
  })

  test('a paired phone is found on the terminal where it is online', () => {
    const tabs = {
      'a:t1': [phone(1, 'd1', 'idle')],
      'b:t9': [phone(1, 'd1', 'online')],
    }
    const found = presenceOfDevice(tabs, 'd1')
    expect(found?.runtimeKey).toBe('b:t9')
    expect(found?.dev.status).toBe('online')
    expect(presenceOfDevice(tabs, 'nobody')).toBeNull()
  })
})
