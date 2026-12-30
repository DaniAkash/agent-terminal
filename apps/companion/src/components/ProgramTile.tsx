import {
  logoMarkup,
  markInk,
  type ProgramArt,
  type ProgramGlyph,
} from '@agent-terminal/core-ui'
import Activity from 'lucide-react-native/icons/activity'
import Cloud from 'lucide-react-native/icons/cloud'
import FileText from 'lucide-react-native/icons/file-text'
import Globe from 'lucide-react-native/icons/globe'
import Lock from 'lucide-react-native/icons/lock'
import Search from 'lucide-react-native/icons/search'
import Server from 'lucide-react-native/icons/server'
import Timer from 'lucide-react-native/icons/timer'
import type { ReactNode } from 'react'
import { View } from 'react-native'
import Svg, { type JsxAST, Path, parse, SvgAst } from 'react-native-svg'
import { usePalette, useScheme } from '@/modules/theme/theme.hooks'

const GLYPHS = {
  activity: Activity,
  server: Server,
  timer: Timer,
  'file-text': FileText,
  search: Search,
  cloud: Cloud,
  globe: Globe,
  lock: Lock,
} as const

/**
 * Logos are parsed once each and kept for the life of the app: a sessions
 * list redraws often, and parsing the same markup on every pass would be
 * wasted work on every row.
 */
const parsed = new Map<string, JsxAST | null>()

function astOf(svg: string): JsxAST | null {
  if (!parsed.has(svg)) parsed.set(svg, parse(svg))
  return parsed.get(svg) ?? null
}

/**
 * The phone's copy of the desktop's program tile: the official logo, as
 * it is, on a neutral rounded tile; a generic glyph for a brandless tool;
 * another agent's plain mark. Programs never wear a status badge here.
 */
export function ProgramTile({
  art,
  size = 14,
}: {
  art: ProgramArt
  size?: number
}) {
  if (art.kind === 'agent') return <AgentMark art={art} size={size} />
  const inner = Math.round(size * 0.78)
  return (
    <Tile
      name={art.name}
      size={size}
      lightInDark={art.kind === 'logo' && art.lightTileInDark === true}
    >
      {art.kind === 'logo' ? (
        <Logo art={art} size={inner} />
      ) : (
        <Glyph glyph={art.glyph} size={inner} />
      )}
    </Tile>
  )
}

function Tile({
  name,
  size,
  lightInDark,
  children,
}: {
  name: string
  size: number
  lightInDark: boolean
  children: ReactNode
}) {
  const scheme = useScheme()
  const palette = usePalette()
  const light = lightInDark && scheme === 'dark'
  return (
    <View
      accessible
      accessibilityLabel={name}
      style={{
        width: size,
        height: size,
        borderRadius: 3,
        backgroundColor: light ? '#ffffff' : palette.surfaceRaised,
        borderWidth: 1,
        borderColor: palette.windowBorder,
      }}
      className="items-center justify-center"
    >
      {children}
    </View>
  )
}

function Logo({
  art,
  size,
}: {
  art: Extract<ProgramArt, { kind: 'logo' }>
  size: number
}) {
  const ast = astOf(logoMarkup(art, useScheme()))
  return ast ? (
    <SvgAst ast={ast} override={{ width: size, height: size }} />
  ) : null
}

function Glyph({ glyph, size }: { glyph: ProgramGlyph; size: number }) {
  const palette = usePalette()
  const Icon = GLYPHS[glyph]
  return <Icon size={size} color={palette.fg2} strokeWidth={1.5} />
}

function AgentMark({
  art,
  size,
}: {
  art: Extract<ProgramArt, { kind: 'agent' }>
  size: number
}) {
  const scheme = useScheme()
  if (!art.art) return null
  const { viewBox, fillRule, paths } = art.art.mark
  const color = markInk(art.art.brand, scheme)
  return (
    <Svg
      width={size}
      height={size}
      viewBox={viewBox}
      accessibilityLabel={art.name}
    >
      {paths.map((d) => (
        <Path key={d} d={d} fill={color} fillRule={fillRule ?? 'nonzero'} />
      ))}
    </Svg>
  )
}
