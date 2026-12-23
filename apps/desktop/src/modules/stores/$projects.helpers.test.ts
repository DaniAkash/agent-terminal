import { describe, expect, test } from 'bun:test'
import {
  projectsForDisk,
  projectsFromDisk,
  type StoredProject,
} from './$projects.helpers'

const tab = (id: string, pinned?: boolean) => ({
  id,
  label: id,
  cmd: '',
  ...(pinned === undefined ? {} : { pinned }),
})

describe('projectsFromDisk', () => {
  test('a file written while pinning existed still loads, without the field', () => {
    const saved: StoredProject[] = [
      {
        id: 'p1',
        name: 'browseros',
        path: '/tmp/browseros',
        pinned: true,
        isExpanded: false,
        tabs: [tab('claude', true), tab('shell', false)],
      },
    ]

    const [project] = projectsFromDisk(saved)

    expect(project).toEqual({
      id: 'p1',
      name: 'browseros',
      path: '/tmp/browseros',
      isExpanded: false,
      tabs: [
        { id: 'claude', label: 'claude', cmd: '' },
        { id: 'shell', label: 'shell', cmd: '' },
      ],
    })
    expect(JSON.stringify(projectsFromDisk(saved))).not.toContain('pinned')
  })

  test('order is the stored order once nothing is pinned', () => {
    const saved: StoredProject[] = [
      { id: 'b', name: 'b', path: '', tabs: [tab('y'), tab('x')] },
      { id: 'a', name: 'a', path: '', tabs: [] },
    ]

    const projects = projectsFromDisk(saved)

    expect(projects.map((p) => p.id)).toEqual(['b', 'a'])
    expect(projects[0]?.tabs.map((t) => t.id)).toEqual(['y', 'x'])
  })

  test('a file whose pinned items drifted from the top opens in the order it was shown', () => {
    const saved: StoredProject[] = [
      { id: 'a', name: 'a', path: '', pinned: false, tabs: [] },
      {
        id: 'b',
        name: 'b',
        path: '',
        pinned: true,
        tabs: [tab('x', false), tab('y', true), tab('z', false)],
      },
    ]

    const projects = projectsFromDisk(saved)

    expect(projects.map((p) => p.id)).toEqual(['b', 'a'])
    expect(projects[0]?.tabs.map((t) => t.id)).toEqual(['y', 'x', 'z'])
  })
})

// A runtime key names a terminal of this run of the app. On disk it would
// send the next launch's terminal to a key the source project may now use.
describe('runtime keys stay off disk', () => {
  const moved = {
    id: 'shell-1a2b',
    label: 'shell',
    cmd: '',
    runtimeKey: 'a:shell',
  }

  test('they are dropped on the way to disk, and nothing else is', () => {
    const [project] = projectsForDisk([
      { id: 'b', name: 'B', path: '', tabs: [moved] },
    ])
    expect(project.tabs[0]).toEqual({
      id: 'shell-1a2b',
      label: 'shell',
      cmd: '',
    })
  })

  test('a file that somehow holds one loads without it', () => {
    const [project] = projectsFromDisk([
      { id: 'b', name: 'B', path: '', tabs: [moved] },
    ])
    expect(project.tabs[0].runtimeKey).toBeUndefined()
  })
})
