import { describe, expect, test } from 'bun:test'
import {
  alsoRunning,
  logoMarkup,
  normaliseProgramKey,
  programArt,
  resolveTabIcons,
  takeWithOverflow,
} from './program.helpers'
import fixture from './program-keys.fixture.json'

const NOW = 1_000_000

describe('normaliseProgramKey', () => {
  test('builds the same keys as the desktop scan', () => {
    for (const { name, argv, key } of fixture) {
      expect(normaliseProgramKey(name, argv)).toBe(key)
    }
  })
})

describe('programArt', () => {
  test('a branded tool gets its logo, through its parent brand when it has none', () => {
    expect(programArt('nvim')).toMatchObject({
      kind: 'logo',
      id: 'neovim',
      name: 'Neovim',
    })
    expect(programArt('k9s')).toMatchObject({ kind: 'logo', id: 'kubernetes' })
  })

  test('a brandless tool gets a glyph and another agent its mark', () => {
    expect(programArt('htop')).toMatchObject({
      kind: 'glyph',
      glyph: 'activity',
    })
    expect(programArt('codex')).toMatchObject({ kind: 'agent', id: 'codex' })
  })

  test('a program with no icon has no art', () => {
    expect(programArt('some-internal-tool')).toBeNull()
  })
})

describe('resolveTabIcons', () => {
  test('an agent keeps the icon and its status, and its tools go to hover', () => {
    const icons = resolveTabIcons(
      {
        agentId: 'claude-code',
        state: 'running',
        programs: ['bun', 'vite', 'rg'],
      },
      NOW,
    )
    expect(icons.visual).toMatchObject({
      kind: 'agent',
      agentId: 'claude-code',
      state: 'in-progress',
    })
    expect(icons.program).toBeNull()
    expect(icons.others.map((a) => a.name)).toEqual(['Bun', 'Vite', 'rg'])
  })

  test('an agent running another agent lists it as a plain mark', () => {
    const icons = resolveTabIcons(
      {
        agentId: 'claude-code',
        state: 'running',
        programs: ['codex', 'claude-code'],
      },
      NOW,
    )
    expect(icons.others.map((a) => `${a.kind}:${a.id}`)).toEqual([
      'agent:codex',
    ])
  })

  test('without an agent the first program with an icon takes the dot', () => {
    const icons = resolveTabIcons(
      { state: 'running', programs: ['my-wrapper', 'npm', 'vite', 'esbuild'] },
      NOW,
    )
    expect(icons.visual.kind).toBe('shell')
    expect(icons.program).toMatchObject({ kind: 'logo', id: 'npm' })
    expect(icons.others.map((a) => a.id)).toEqual(['vite', 'esbuild'])
  })

  test('a single program is one icon and nothing on hover', () => {
    const icons = resolveTabIcons({ state: 'running', programs: ['vim'] }, NOW)
    expect(icons.program).toMatchObject({ id: 'vim' })
    expect(icons.others).toEqual([])
  })

  test('two keys for one logo show it once', () => {
    const icons = resolveTabIcons(
      { state: 'running', programs: ['npm', 'npx'] },
      NOW,
    )
    expect(icons.others).toEqual([])
  })

  test('a shell at its prompt keeps its dot', () => {
    const icons = resolveTabIcons({ state: 'idle' }, NOW)
    expect(icons.visual).toMatchObject({ kind: 'shell', dot: 'idle' })
    expect(icons.program).toBeNull()
  })
})

describe('row overflow and accessible words', () => {
  test('three on the row, the rest as a count', () => {
    expect(takeWithOverflow([1, 2, 3, 4, 5], 3)).toEqual({
      shown: [1, 2, 3],
      overflow: 2,
    })
    expect(takeWithOverflow([1], 3)).toEqual({ shown: [1], overflow: 0 })
  })

  test('the description names every other program', () => {
    const { others } = resolveTabIcons(
      { agentId: 'claude-code', state: 'running', programs: ['bun', 'rg'] },
      NOW,
    )
    expect(alsoRunning(others)).toBe('also running Bun, rg')
    expect(alsoRunning([])).toBeUndefined()
  })
})

describe('programs that report their own status', () => {
  test('a reporter that is not a known agent wears its own logo with the badge', () => {
    const icons = resolveTabIcons(
      { agentId: 'terraform', state: 'awaiting', programs: ['terraform'] },
      NOW,
    )
    expect(icons.visual).toMatchObject({
      kind: 'agent',
      state: 'awaiting',
      art: null,
    })
    expect(icons.visual.kind === 'agent' && icons.visual.program).toMatchObject(
      {
        kind: 'logo',
        id: 'terraform',
      },
    )
    expect(icons.others).toEqual([])
  })

  test('a report from a program only on hover keeps the row on the first program', () => {
    const icons = resolveTabIcons(
      { agentId: 'turbo', state: 'running', programs: ['vim', 'turbo'] },
      NOW,
    )
    expect(icons.visual.kind).toBe('shell')
    expect(icons.program).toMatchObject({ id: 'vim' })
    expect(icons.others.map((a) => a.id)).toEqual(['turborepo'])
    expect(icons.programReport).toEqual({
      id: 'turborepo',
      state: 'in-progress',
    })
  })

  test('a reporter with no icon keeps the generic mark', () => {
    const icons = resolveTabIcons(
      { agentId: 'some-tool', state: 'running' },
      NOW,
    )
    expect(icons.visual.kind === 'agent' && icons.visual.program).toBeFalsy()
  })
})

describe('logoMarkup', () => {
  test('the dark variant draws in the dark theme, unless the logo sits on the light tile', () => {
    const turbo = programArt('turbo')
    const tmux = programArt('tmux')
    if (turbo?.kind !== 'logo' || tmux?.kind !== 'logo')
      throw new Error('expected logos')
    expect(logoMarkup(turbo, 'dark')).toBe(turbo.dark ?? '')
    expect(logoMarkup(turbo, 'light')).toBe(turbo.light)
    expect(logoMarkup(tmux, 'dark')).toBe(tmux.light)
  })
})
