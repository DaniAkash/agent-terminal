import { agentArt, deriveTabVisual } from '../agent/agent.helpers'
import { AGENT_BRANDS } from '../agent/agent.registry'
import type { AgentVisual, TabVisualInput } from '../agent/agent.types'
import {
  PROGRAM_ALIASES,
  PROGRAM_GLYPHS,
  PROGRAM_LOGOS,
} from './program.registry'
import type { ProgramArt, TabIcons } from './program.types'

const MAX_KEY_LEN = 32
const INTERPRETERS = [
  'python3',
  'python',
  'node',
  'bun',
  'deno',
  'ruby',
  'perl',
]
const SCRIPT_EXTENSIONS = [
  '.js',
  '.mjs',
  '.cjs',
  '.ts',
  '.mts',
  '.py',
  '.rb',
  '.pl',
]

/**
 * The name a process is known by, for its icon: lowercase, at most 32
 * characters of `[a-z0-9_.+-]`, never a path or an argument.
 *
 * The desktop's process scan builds the same key in Rust, and both sides
 * test against `program-keys.fixture.json`. This copy is for keys that do
 * not come from the scan, like a reported OSC 7501 `app`.
 */
export function normaliseProgramKey(name: string, argv: string): string | null {
  const tokens = argv.split(/\s+/).filter(Boolean)
  const exe = tokens[0] ?? name
  const base = stripInterpreterVersion(
    (exe.split('/').pop() ?? '').replace(/^-+/, '').toLowerCase(),
  )
  const key = INTERPRETERS.includes(base)
    ? (scriptKey(tokens.slice(1)) ?? base)
    : base
  return isValidKey(key) ? key : null
}

function stripInterpreterVersion(base: string): string {
  for (const stem of INTERPRETERS) {
    if (base.startsWith(stem) && /^[\d.]*$/.test(base.slice(stem.length)))
      return stem
  }
  return base
}

function scriptKey(args: string[]): string | null {
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] ?? ''
    if (arg === '-m') {
      const module = args[i + 1]
      return module === undefined
        ? null
        : (module.split('.')[0] ?? '').toLowerCase()
    }
    if (arg.startsWith('-')) continue
    const isScript =
      arg.includes('/') || SCRIPT_EXTENSIONS.some((ext) => arg.endsWith(ext))
    return isScript ? packageOf(arg) : null
  }
  return null
}

function packageOf(script: string): string {
  const modules = script.lastIndexOf('node_modules/')
  if (modules !== -1) {
    const [first = '', second] = script
      .slice(modules + 'node_modules/'.length)
      .split('/')
    return (
      first === '.bin' || first.startsWith('@') ? (second ?? first) : first
    ).toLowerCase()
  }
  const dist = script.indexOf('/dist/')
  if (dist !== -1)
    return (script.slice(0, dist).split('/').pop() ?? '').toLowerCase()
  const file = script.split('/').pop() ?? script
  const dot = file.lastIndexOf('.')
  return (dot > 0 ? file.slice(0, dot) : file).toLowerCase()
}

function isValidKey(key: string): boolean {
  return (
    key.length > 0 && key.length <= MAX_KEY_LEN && /^[a-z0-9_.+-]+$/.test(key)
  )
}

/**
 * How to draw a program, from its key: another agent as its mark, a
 * branded tool as its logo, a brandless tool as a glyph. Null for a
 * program this build has no icon for, which then shows no icon at all.
 */
export function programArt(key: string): ProgramArt | null {
  const brand = AGENT_BRANDS[key]
  if (brand)
    return {
      kind: 'agent',
      id: key,
      name: brand.displayName,
      art: agentArt(key),
    }
  const logoId = PROGRAM_ALIASES[key]
  if (logoId) return { kind: 'logo', id: logoId, ...PROGRAM_LOGOS[logoId] }
  const glyph = PROGRAM_GLYPHS[key]
  if (glyph) return { kind: 'glyph', id: key, name: key, glyph }
  return null
}

/** What `resolveTabIcons` needs: the visual's input plus the program keys. */
export interface TabIconsInput extends TabVisualInput {
  /** Program keys, oldest first, as the desktop's scan reports them. */
  programs?: readonly string[] | undefined
}

/**
 * Everything a tab row draws, derived once for both apps.
 *
 * An agent keeps the tab's icon and its status whatever it runs; the
 * programs it runs are the hover list. Without an agent, the oldest
 * program with an icon takes the dot's place and the rest are the hover
 * list. Programs carry no status: only the agent, or the shell, has one.
 */
export function resolveTabIcons(input: TabIconsInput, now: number): TabIcons {
  const visual = deriveTabVisual(input, now)
  const seen = new Set<string>()
  const arts: ProgramArt[] = []
  for (const key of input.programs ?? []) {
    const art = programArt(key)
    if (!art || seen.has(`${art.kind}:${art.id}`)) continue
    seen.add(`${art.kind}:${art.id}`)
    arts.push(art)
  }
  if (visual.kind === 'agent') {
    const reporter = visual.art === null ? programArt(visual.agentId) : null
    if (reporter) return reporterIcons(input, now, visual, reporter, arts)
    return {
      visual,
      program: null,
      others: arts.filter(
        (a) => !(a.kind === 'agent' && a.id === visual.agentId),
      ),
    }
  }
  const [program = null, ...others] = arts
  return { visual, program, others }
}

function sameArt(a: ProgramArt, b: ProgramArt): boolean {
  return a.kind === b.kind && a.id === b.id
}

/**
 * A tab whose status comes from a program that is not a known agent, over
 * OSC 7501. Its own icon wears the badges, unless it is not the tab's
 * first program: then the row keeps the first program and the report
 * belongs to its entry in the hover card.
 */
function reporterIcons(
  input: TabIconsInput,
  now: number,
  visual: AgentVisual,
  reporter: ProgramArt,
  arts: ProgramArt[],
): TabIcons {
  const [first] = arts
  if (
    first &&
    !sameArt(first, reporter) &&
    arts.some((a) => sameArt(a, reporter))
  ) {
    return {
      visual: deriveTabVisual(
        { ...input, agentId: undefined, state: 'running' },
        now,
      ),
      program: first,
      others: arts.slice(1),
      programReport: { id: reporter.id, state: visual.state },
    }
  }
  return {
    visual: { ...visual, program: reporter },
    program: null,
    others: arts.filter((a) => !sameArt(a, reporter)),
  }
}

/** The first `max` of a list and how many it leaves out, for "+N". */
export function takeWithOverflow<T>(
  items: readonly T[],
  max: number,
): { shown: T[]; overflow: number } {
  return {
    shown: items.slice(0, max),
    overflow: Math.max(0, items.length - max),
  }
}

/** The words for a tab's other programs, for an accessible description. */
export function alsoRunning(
  others: readonly ProgramArt[] | undefined,
): string | undefined {
  if (!others || others.length === 0) return undefined
  return `also running ${others.map((a) => a.name).join(', ')}`
}

/**
 * The markup to draw a logo with in a theme: its dark variant in the dark
 * theme, unless it sits on the light tile there, which keeps the light one.
 */
export function logoMarkup(
  art: Extract<ProgramArt, { kind: 'logo' }>,
  scheme: 'light' | 'dark',
): string {
  if (scheme === 'light' || art.lightTileInDark) return art.light
  return art.dark ?? art.light
}
