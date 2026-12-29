import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { COLOR_ROLES, STATUS } from '@agent-terminal/core-ui'
import { Resvg } from '@resvg/resvg-js'
import satori from 'satori'
import { OG_IMAGE_HEIGHT, OG_IMAGE_WIDTH } from '#lib/seo.ts'

export type OgCard = { eyebrow: string; title: string; subtitle: string }

// The element shape satori walks, the same shape React's createElement returns.
type Node = {
  type: string
  key: null
  props: Record<string, unknown> & { children?: Node | Node[] | string }
}

const require = createRequire(import.meta.url)

function font(file: string): Buffer {
  return readFileSync(require.resolve(file))
}

const FONTS = [
  {
    name: 'Geist',
    data: font('@fontsource/geist/files/geist-latin-400-normal.woff'),
    weight: 400 as const,
  },
  {
    name: 'Geist',
    data: font('@fontsource/geist/files/geist-latin-600-normal.woff'),
    weight: 600 as const,
  },
  {
    name: 'JetBrains Mono',
    data: font(
      '@fontsource/jetbrains-mono/files/jetbrains-mono-latin-500-normal.woff',
    ),
    weight: 500 as const,
  },
]

const ICON = Object.values(
  import.meta.glob<string>('/static/agent-terminal-icon.svg', {
    query: '?raw',
    import: 'default',
    eager: true,
  }),
)[0]
const ICON_URL = `data:image/svg+xml;base64,${Buffer.from(ICON).toString('base64')}`

const PADDING = 72
const ROLE = COLOR_ROLES.dark
const STATE = STATUS.dark

function el(
  type: string,
  style: Record<string, unknown>,
  children?: Node | Node[] | string,
  extra: Record<string, unknown> = {},
): Node {
  return { type, key: null, props: { style, children, ...extra } }
}

function statusChip(color: string, label: string): Node {
  return el('div', { display: 'flex', alignItems: 'center', gap: 12 }, [
    el('div', {
      width: 14,
      height: 14,
      borderRadius: 7,
      backgroundColor: color,
    }),
    el('div', { color: ROLE.fg2 }, label),
  ])
}

/** Shortens at a word boundary so a long description never overflows the card. */
function clip(text: string, max: number): string {
  if (text.length <= max) return text
  const cut = text.slice(0, max)
  return `${cut.slice(0, cut.lastIndexOf(' ')).replace(/[,.;:]$/, '')}…`
}

function tree(card: OgCard): Node {
  const titleSize = card.title.length > 40 ? 64 : 76
  return el(
    'div',
    {
      // Satori sizes the root as content-box, so the padding comes off the canvas size.
      width: OG_IMAGE_WIDTH - 2 * PADDING,
      height: OG_IMAGE_HEIGHT - 2 * PADDING,
      display: 'flex',
      flexDirection: 'column',
      justifyContent: 'space-between',
      padding: PADDING,
      backgroundColor: ROLE.surface0,
      backgroundImage: `radial-gradient(circle at 100% 0%, ${ROLE.primarySoft}, transparent 55%)`,
      fontFamily: 'Geist',
      color: ROLE.fg1,
    },
    [
      el(
        'div',
        {
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
        },
        [
          el('div', { display: 'flex', alignItems: 'center', gap: 18 }, [
            el('img', { borderRadius: 12 }, undefined, {
              src: ICON_URL,
              width: 56,
              height: 56,
            }),
            el(
              'div',
              { fontSize: 32, fontWeight: 600, letterSpacing: -0.5 },
              'Agent Terminal',
            ),
          ]),
          el(
            'div',
            {
              fontFamily: 'JetBrains Mono',
              fontSize: 24,
              color: ROLE.primary,
              border: `2px solid ${ROLE.windowBorder}`,
              backgroundColor: ROLE.surface1,
              borderRadius: 999,
              padding: '8px 22px',
            },
            card.eyebrow,
          ),
        ],
      ),
      el('div', { display: 'flex', flexDirection: 'column', gap: 24 }, [
        el(
          'div',
          {
            fontSize: titleSize,
            fontWeight: 600,
            lineHeight: 1.05,
            letterSpacing: -2,
            maxWidth: 1000,
          },
          card.title,
        ),
        el(
          'div',
          { fontSize: 30, lineHeight: 1.4, color: ROLE.fg2, maxWidth: 980 },
          clip(card.subtitle, 125),
        ),
      ]),
      el(
        'div',
        {
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          fontFamily: 'JetBrains Mono',
          fontSize: 22,
        },
        [
          el('div', { display: 'flex', gap: 36 }, [
            statusChip(STATE.running, 'working'),
            statusChip(STATE.awaiting, 'needs you'),
            statusChip(STATE.done, 'done'),
          ]),
          el('div', { color: ROLE.fg3 }, 'agent-terminal.org'),
        ],
      ),
    ],
  )
}

export async function renderOgImage(card: OgCard): Promise<Uint8Array> {
  const svg = await satori(tree(card), {
    width: OG_IMAGE_WIDTH,
    height: OG_IMAGE_HEIGHT,
    fonts: FONTS,
  })
  return new Resvg(svg, { fitTo: { mode: 'width', value: OG_IMAGE_WIDTH } })
    .render()
    .asPng()
}

/** The brand mark as a square PNG, for platforms that ignore SVG icons. */
export function renderIconPng(size: number): Uint8Array {
  return new Resvg(ICON, { fitTo: { mode: 'width', value: size } })
    .render()
    .asPng()
}
