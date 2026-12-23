import { describe, expect, test } from 'bun:test'
import {
  agentArt,
  deriveTabVisual,
  doneExpiresAt,
  hasDangerFlag,
  markInk,
} from './agent.helpers'
import { AGENT_MARKS } from './agent.marks'
import { AGENT_BRANDS, FULL_PERMISSION_FLAGS } from './agent.registry'
import { DONE_LINGER_MS, type WireTabState } from './agent.types'

const NOW = 1_700_000_000_000

/** Derive and narrow, so a test reading `.dot` fails loudly on a wrong kind. */
function shell(input: Parameters<typeof deriveTabVisual>[0]) {
  const visual = deriveTabVisual(input, NOW)
  if (visual.kind !== 'shell') throw new Error('expected a shell visual')
  return visual
}

function agent(input: Parameters<typeof deriveTabVisual>[0]) {
  const visual = deriveTabVisual(input, NOW)
  if (visual.kind !== 'agent') throw new Error('expected an agent visual')
  return visual
}

describe('hasDangerFlag', () => {
  test('no command means no claim either way', () => {
    expect(hasDangerFlag(undefined)).toBe(false)
    expect(hasDangerFlag('')).toBe(false)
  })

  test('recognises every flag any agent declares', () => {
    for (const flag of FULL_PERMISSION_FLAGS) {
      expect(hasDangerFlag(`some-agent ${flag}`)).toBe(true)
    }
  })

  test('recognises a flag given a value', () => {
    expect(hasDangerFlag('codex --yolo=true')).toBe(true)
  })

  test('a plain agent command is not dangerous', () => {
    expect(hasDangerFlag('claude --model opus')).toBe(false)
    expect(hasDangerFlag('codex')).toBe(false)
  })

  test('a flag name inside another value is not the flag', () => {
    expect(hasDangerFlag('codex --model my--yolo-model')).toBe(false)
    expect(hasDangerFlag('codex --yolo-extra')).toBe(false)
    expect(hasDangerFlag('claude --api-key sk-x--yolo-y')).toBe(false)
  })
})

describe('agentArt', () => {
  test('pairs a registered agent with its geometry', () => {
    const art = agentArt('claude-code')
    expect(art?.brand).toBe(AGENT_BRANDS['claude-code'])
    expect(art?.mark).toBe(AGENT_MARKS['claude-code'])
  })

  test('an agent this build does not know has no artwork', () => {
    expect(agentArt('not-an-agent')).toBeNull()
  })
})

describe('deriveTabVisual, shell tabs', () => {
  test('a running command pulses, an idle one does not', () => {
    const running = shell({ state: 'running' })
    expect(running).toMatchObject({
      kind: 'shell',
      dot: 'running',
      pulses: true,
    })
    expect(shell({ state: 'idle' }).pulses).toBe(false)
  })

  test('a finished command lingers, then goes out', () => {
    const lit = shell({ state: 'done', stateAt: NOW - 1_000 })
    expect(lit).toMatchObject({ dot: 'done', label: 'done' })

    const expired = shell({ state: 'done', stateAt: NOW - DONE_LINGER_MS - 1 })
    expect(expired).toMatchObject({ dot: 'idle', label: 'idle' })
  })

  test('an unstamped done stays lit rather than guessing', () => {
    // What a tree loaded from disk looks like before the first sync.
    expect(shell({ state: 'done' }).dot).toBe('done')
  })

  test('a failure does not expire, because it is still actionable', () => {
    const old = shell({ state: 'error', stateAt: NOW - DONE_LINGER_MS * 100 })
    expect(old).toMatchObject({ dot: 'error', label: 'failed' })
  })

  test('a shell never shows the permissions badge', () => {
    expect(shell({ state: 'running', fullPermissions: true }).showDanger).toBe(
      false,
    )
  })
})

describe('deriveTabVisual, agent tabs', () => {
  test('carries the brand and the geometry for a known agent', () => {
    const visual = agent({ agentId: 'claude-code', state: 'running' })
    expect(visual.art?.brand.displayName).toBe('Claude Code')
    expect(visual.art?.mark.paths.length).toBeGreaterThan(0)
  })

  test('an unknown agent degrades to no brand rather than throwing', () => {
    const visual = agent({ agentId: 'some-future-agent', state: 'idle' })
    expect(visual.art).toBeNull()
    expect(visual.agentId).toBe('some-future-agent')
  })

  test('maps each wire state onto one badge', () => {
    // `done` and `error` are deliberately distinct: an agent that reports
    // its own failure is a witness OSC 133 never was.
    const cases: Array<[WireTabState, string]> = [
      ['awaiting', 'awaiting'],
      ['running', 'in-progress'],
      ['done', 'completed'],
      ['error', 'error'],
      ['idle', 'idle'],
    ]
    for (const [wire, expected] of cases) {
      expect(agent({ agentId: 'codex', state: wire }).state).toBe(
        expected as never,
      )
    }
  })

  test('a finished turn does NOT expire the way a finished command does', () => {
    // An exited command is news for a few seconds. An agent that finished
    // its turn is something still waiting to be read, so it stays marked.
    const ancient = agent({
      agentId: 'claude-code',
      state: 'done',
      stateAt: NOW - DONE_LINGER_MS * 1000,
    })
    expect(ancient.state).toBe('completed')
  })

  test('an idle mark dims unless the session is the one on screen', () => {
    const background = agent({ agentId: 'codex', state: 'idle' })
    const onScreen = agent({ agentId: 'codex', state: 'idle', active: true })
    expect(background.dimmed).toBe(true)
    expect(onScreen.dimmed).toBe(false)
  })

  test('the permissions badge follows the verdict the desktop sent', () => {
    const yes = agent({
      agentId: 'claude-code',
      state: 'running',
      fullPermissions: true,
    })
    const no = agent({
      agentId: 'claude-code',
      state: 'running',
      fullPermissions: false,
    })
    expect(yes.showDanger).toBe(true)
    expect(no.showDanger).toBe(false)
  })
})

describe('doneExpiresAt', () => {
  test('arms a timer only for a lit shell dot', () => {
    expect(doneExpiresAt({ state: 'done', stateAt: NOW })).toBe(
      NOW + DONE_LINGER_MS,
    )
    expect(doneExpiresAt({ state: 'running', stateAt: NOW })).toBeNull()
    expect(doneExpiresAt({ state: 'done' })).toBeNull()
  })

  test('an agent has nothing to expire', () => {
    expect(
      doneExpiresAt({ agentId: 'claude-code', state: 'done', stateAt: NOW }),
    ).toBeNull()
  })
})

describe('the agent registry and the mark table stay in step', () => {
  test('every brand has geometry and every mark has a brand', () => {
    expect(Object.keys(AGENT_MARKS).sort()).toEqual(
      Object.keys(AGENT_BRANDS).sort(),
    )
  })

  test('every mark is drawable', () => {
    for (const [id, mark] of Object.entries(AGENT_MARKS)) {
      expect(mark.viewBox, `${id} viewBox`).toMatch(
        /^-?[\d.]+ -?[\d.]+ [\d.]+ [\d.]+$/,
      )
      expect(mark.paths.length, `${id} path count`).toBeGreaterThan(0)
      for (const d of mark.paths) {
        // Every path must open with a move, or the renderer draws from
        // wherever the previous one ended. This is the check that catches
        // a rect or polygon converted by hand and left headless.
        //
        // Not asserting a trailing `Z`: a fill implicitly closes its
        // subpaths, and some of this artwork is authored without one.
        expect(d.trimStart()[0], `${id} path start`).toMatch(/[Mm]/)
        expect(d, `${id} path commands`).toMatch(/[0-9]/)
        expect(d, `${id} is geometry, not markup`).not.toContain('<')
      }
    }
  })
})

/** WCAG contrast of an opaque `#rrggbb` colour against white. */
function contrastOnWhite(hex: string): number {
  const channel = (i: number) => {
    const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }
  const l = 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5)
  return 1.05 / (l + 0.05)
}

describe('markInk', () => {
  test('a pale mark uses its light ink on the light theme only', () => {
    const codex = AGENT_BRANDS.codex
    if (!codex) throw new Error('registry is missing codex')
    expect(markInk(codex, 'light')).toBe('#3b3f45')
    expect(markInk(codex, 'dark')).toBe(codex.color)
  })

  test('a mark without a light ink keeps its brand colour on both themes', () => {
    const claude = AGENT_BRANDS['claude-code']
    if (!claude) throw new Error('registry is missing claude-code')
    expect(markInk(claude, 'light')).toBe(claude.color)
    expect(markInk(claude, 'dark')).toBe(claude.color)
  })

  test('every mark reads at 3:1 or better on the light surface', () => {
    for (const [id, brand] of Object.entries(AGENT_BRANDS)) {
      const ratio = contrastOnWhite(markInk(brand, 'light'))
      expect({ id, readable: ratio >= 3 }).toEqual({ id, readable: true })
    }
  })
})
