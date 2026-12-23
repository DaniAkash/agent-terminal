import { describe, expect, test } from 'bun:test'
import type { Project } from '@/screens/workspace/workspace.types'
import {
  makeTabKey,
  placeOfRuntimeKey,
  runtimeKeyFor,
  runtimeKeyOf,
} from './workspace.helpers'

// This test is the companion of the Rust-side pin
// `compose_tab_id_matches_desktop_makeTabKey` in
// `src-tauri/src/projects_cache.rs`. Both tests assert the SAME string
// for the SAME inputs. If either drifts (e.g. someone changes the
// delimiter from ':' to '/'), mobile and desktop stop sharing PTY
// sessions for the "same" tab because the two sides compute different
// PtyMap keys. The failing test surfaces the drift on whichever side
// changed; a matching update to the other side is required to restore
// green CI.
describe('makeTabKey', () => {
  test('composes <projectId>:<tabId> — must match Rust compose_tab_id', () => {
    // Baseline case pinned identically in Rust's
    // compose_tab_id_matches_desktop_makeTabKey.
    expect(makeTabKey('control-center', 'shell-a9e7')).toBe(
      'control-center:shell-a9e7',
    )
    // Edge case with a colon in the raw id.
    expect(makeTabKey('p', 'a:b')).toBe('p:a:b')
  })
})

// A terminal keeps the key it started under, so a tab that moved to another
// project is found by that key and not by its place.
describe('runtime keys', () => {
  const projects: Project[] = [
    { id: 'a', name: 'A', path: '', tabs: [] },
    {
      id: 'b',
      name: 'B',
      path: '',
      tabs: [
        { id: 'shell', label: 'shell', cmd: '' },
        { id: 'shell-1a2b', label: 'shell', cmd: '', runtimeKey: 'a:shell' },
      ],
    },
  ]

  test('a tab that never moved runs under its place', () => {
    expect(runtimeKeyFor(projects, 'b', 'shell')).toBe('b:shell')
  })

  test('a moved tab keeps the key its terminal started with', () => {
    expect(runtimeKeyOf('b', projects[1].tabs[1])).toBe('a:shell')
    expect(runtimeKeyFor(projects, 'b', 'shell-1a2b')).toBe('a:shell')
  })

  test('a runtime key finds its tab where it is now, never by splitting', () => {
    expect(placeOfRuntimeKey(projects, 'a:shell')).toEqual({
      projectId: 'b',
      tabId: 'shell-1a2b',
    })
    expect(placeOfRuntimeKey(projects, 'b:shell')).toEqual({
      projectId: 'b',
      tabId: 'shell',
    })
    // The moved tab's new place is not a key any terminal runs under.
    expect(placeOfRuntimeKey(projects, 'b:shell-1a2b')).toBeNull()
  })
})
