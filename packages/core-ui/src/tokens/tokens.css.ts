import { COLOR_ROLES } from './tokens.colors'
import { ELEVATION, MOTION, RADIUS } from './tokens.geometry'
import { STATUS } from './tokens.status'
import { FONT_FAMILIES, TYPE_SCALE } from './tokens.type'
import type { StatusColors, Theme } from './tokens.types'

/**
 * Status keys each app writes as an alias of another variable, so the
 * relationship stays visible in its CSS instead of as two equal literals.
 */
const ALIASED_STATUS = new Set<keyof StatusColors>([
  'done',
  'doneText',
  'warning',
  'warningText',
])

const HEADER = [
  '/* Generated from packages/core-ui/src/tokens by',
  '   packages/core-ui/scripts/generate-token-css.ts. Do not edit by hand:',
  '   change the token module and run `bun run tokens:generate`. */',
]

function kebab(key: string): string {
  return key.replace(/([a-z])([A-Z0-9])/g, '$1-$2').toLowerCase()
}

/** Every literal colour variable for a theme, by desktop variable name. */
export function colorDeclarations(theme: Theme): [string, string][] {
  const roles = Object.entries(COLOR_ROLES[theme]).map(
    ([key, value]): [string, string] => [`--${kebab(key)}`, value],
  )
  const status = Object.entries(STATUS[theme])
    .filter(([key]) => !ALIASED_STATUS.has(key as keyof StatusColors))
    .map(([key, value]): [string, string] => [`--status-${kebab(key)}`, value])
  return [...roles, ...status]
}

function elevationDeclarations(theme: Theme): [string, string][] {
  return [
    [
      '--elevation-popover',
      `0 0 0 1px var(--window-border), ${ELEVATION[theme].popover}`,
    ],
    [
      '--elevation-dialog',
      `var(--elevation-popover), ${ELEVATION[theme].dialog}`,
    ],
  ]
}

function block(
  selector: string,
  declarations: [string, string][],
  indent: string,
): string[] {
  return [
    `${indent}${selector} {`,
    ...declarations.map(([name, value]) => `${indent}  ${name}: ${value};`),
    `${indent}}`,
  ]
}

/**
 * The desktop's token values: light on `:root`, dark on the app's own
 * `data-theme` toggle, and the same dark set again for the case where the
 * inline theme script never ran and the OS prefers dark.
 */
export function renderDesktopTokenCss(): string {
  const dark = [...colorDeclarations('dark'), ...elevationDeclarations('dark')]
  return `${[
    ...HEADER,
    '',
    ...block(
      ':root',
      [...colorDeclarations('light'), ...elevationDeclarations('light')],
      '',
    ),
    '',
    ...block(':root[data-theme="dark"]', dark, ''),
    '',
    '@media (prefers-color-scheme: dark) {',
    ...block(':root:not([data-theme])', dark, '  '),
    '}',
  ].join('\n')}\n`
}

/**
 * The companion's token values in the shape uniwind reads: per-theme
 * variables inside `@layer theme`, one `@variant` per theme, each
 * declaring the same names (uniwind errors at runtime otherwise).
 */
export function renderCompanionTokenCss(): string {
  return `${[
    '/* biome-ignore-all lint/suspicious/noDuplicateCustomProperties: the light',
    ' * and dark variants redefine the same names; uniwind applies one. */',
    ...HEADER,
    '',
    '@layer theme {',
    '  :root {',
    ...block('@variant light', colorDeclarations('light'), '    '),
    '',
    ...block('@variant dark', colorDeclarations('dark'), '    '),
    '  }',
    '}',
  ].join('\n')}\n`
}

/** Radius, motion, mono family and the app type scale, as CSS variables. */
function geometryDeclarations(): [string, string][] {
  const radius = Object.entries(RADIUS).map(([key, value]): [string, string] => [
    `--radius-${key}`,
    `${value}px`,
  ])
  const type = Object.entries(TYPE_SCALE).flatMap(
    ([key, step]): [string, string][] => [
      [`--text-${kebab(key)}`, `${step.size}px`],
      [`--text-${kebab(key)}--line-height`, `${step.lineHeight}px`],
    ],
  )
  return [
    ...radius,
    ...type,
    ['--motion-fast', `${MOTION.fast}ms`],
    ['--motion-base', `${MOTION.base}ms`],
    ['--motion-easing', `cubic-bezier(${MOTION.easing.join(', ')})`],
    ['--font-mono-family', `"${FONT_FAMILIES.monoDesktop}"`],
  ]
}

/**
 * The website's token values: the desktop's theme blocks, so the site
 * matches the app in both themes, plus the theme-independent geometry.
 */
export function renderWebsiteTokenCss(): string {
  return `${renderDesktopTokenCss()}\n${block(':root', geometryDeclarations(), '').join('\n')}\n`
}
