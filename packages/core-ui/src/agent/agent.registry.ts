import type { AgentBrand } from './agent.types'

/**
 * Per-agent brand data, keyed by the id the Rust agent registry assigns
 * (`agents::AgentProfile.id`). The same keys travel on the wire as
 * `TabSummary.agent_id`, so desktop, Rust and mobile all name agents
 * identically and a lookup that misses means a genuinely unknown agent
 * rather than a spelling difference.
 *
 * Colours are brand colours, so they are fixed rather than themed, except
 * that a mark too pale to read on white carries an `inkOnLight` for the
 * light theme. The state colours around them are themed; those live in
 * `STATE_COLORS`.
 */
export const AGENT_BRANDS: Record<string, AgentBrand> = {
  'claude-code': {
    color: '#D97757',
    glow: 'rgba(217,119,87,0.55)',
    displayName: 'Claude Code',
    fullPermissionFlags: ['--dangerously-skip-permissions'],
  },
  codex: {
    color: '#e6e8eb',
    inkOnLight: '#3b3f45',
    glow: 'rgba(230,232,235,0.45)',
    displayName: 'Codex CLI',
    fullPermissionFlags: ['--yolo'],
  },
  opencode: {
    color: '#ebe9e6',
    inkOnLight: '#3b3f45',
    glow: 'rgba(235,233,230,0.45)',
    displayName: 'opencode',
    fullPermissionFlags: [],
  },
  kilo: {
    color: '#cddc39',
    inkOnLight: '#6b7a00',
    glow: 'rgba(205,220,57,0.45)',
    displayName: 'Kilo Code',
    fullPermissionFlags: [],
  },
  kimi: {
    color: '#027aff',
    glow: 'rgba(2,122,255,0.5)',
    displayName: 'Kimi Code',
    fullPermissionFlags: [],
  },
  amp: {
    color: '#f34e3f',
    glow: 'rgba(243,78,63,0.5)',
    displayName: 'Amp',
    fullPermissionFlags: [],
  },
  mastracode: {
    color: '#e6e8eb',
    inkOnLight: '#3b3f45',
    glow: 'rgba(230,232,235,0.45)',
    displayName: 'Mastra',
    fullPermissionFlags: [],
  },
  'qwen-code': {
    color: '#615ced',
    glow: 'rgba(97,92,237,0.5)',
    displayName: 'Qwen Code',
    fullPermissionFlags: [],
  },
  fx: {
    color: '#e6e8eb',
    inkOnLight: '#3b3f45',
    glow: 'rgba(230,232,235,0.45)',
    displayName: 'fx',
    fullPermissionFlags: [],
  },
  'docker-agent': {
    color: '#008fe2',
    glow: 'rgba(0,143,226,0.5)',
    displayName: 'Docker Agent',
    fullPermissionFlags: [],
  },
  vibe: {
    color: '#ee792f',
    inkOnLight: '#c95f1c',
    glow: 'rgba(238,121,47,0.5)',
    displayName: 'Mistral Vibe',
    fullPermissionFlags: [],
  },
  openclaw: {
    color: '#ff4d4d',
    glow: 'rgba(255,77,77,0.5)',
    displayName: 'OpenClaw',
    fullPermissionFlags: [],
  },
  pi: {
    color: '#4d9abf',
    glow: 'rgba(77,154,191,0.5)',
    displayName: 'Pi',
    fullPermissionFlags: [],
  },
  grok: {
    color: '#e6e8eb',
    inkOnLight: '#3b3f45',
    glow: 'rgba(230,232,235,0.45)',
    displayName: 'Grok Build',
    fullPermissionFlags: [],
  },
  antigravity: {
    color: '#3186ff',
    glow: 'rgba(49,134,255,0.5)',
    displayName: 'Antigravity CLI',
    fullPermissionFlags: [],
  },
}

/**
 * Colours for the state badges, by intent rather than by hex.
 *
 * The two apps already agreed on most of these by accident: the
 * desktop's `--running-dot` and the companion's `--success` hold the
 * same two values, and both call the awaiting amber `#e0af68`. Naming
 * the intents here turns that coincidence into something a change has to
 * go through.
 */
export const STATE_COLORS = {
  light: {
    running: '#2e8b3d',
    awaiting: '#b26a00',
    error: '#c23648',
  },
  dark: {
    running: '#9ece6a',
    awaiting: '#e0af68',
    error: '#f7768e',
  },
} as const

/**
 * Every flag that hands any agent full permissions.
 *
 * Flattened across agents rather than checked per agent, because a tab's
 * command is matched before its agent id is necessarily known, and a
 * `--yolo` in a claude command means the same dangerous thing whichever
 * registry entry declared it.
 */
export const FULL_PERMISSION_FLAGS: readonly string[] = Object.values(
  AGENT_BRANDS,
).flatMap((brand) => brand.fullPermissionFlags)
