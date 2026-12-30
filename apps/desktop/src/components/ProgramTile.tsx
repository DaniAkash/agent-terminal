import type { ProgramArt, ProgramGlyph } from '@agent-terminal/core-ui'
import {
  Activity,
  Cloud,
  FileText,
  Globe,
  Lock,
  type LucideIcon,
  Search,
  Server,
  Timer,
} from 'lucide-react'
import { AgentGlyph } from '@/components/AgentGlyph'
import { agentBrandVisual } from '@/components/agent.helpers'
import { cn } from '@/lib/utils'

const GLYPHS: Record<ProgramGlyph, LucideIcon> = {
  activity: Activity,
  server: Server,
  timer: Timer,
  'file-text': FileText,
  search: Search,
  cloud: Cloud,
  globe: Globe,
  lock: Lock,
}

/**
 * Data URLs are built once per logo. Each `<img>` is its own document, so a
 * logo can neither run anything nor see another logo's gradient ids.
 */
const dataUrls = new Map<string, string>()

function dataUrl(svg: string): string {
  let url = dataUrls.get(svg)
  if (url === undefined) {
    url = `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`
    dataUrls.set(svg, url)
  }
  return url
}

/**
 * One program's icon: its official logo, as it is, on a neutral rounded
 * tile; a generic glyph for a tool with no brand; another agent's plain
 * mark. Programs never wear a status badge.
 */
export function ProgramTile({
  art,
  size = 14,
}: {
  art: ProgramArt
  size?: number
}) {
  if (art.kind === 'agent') {
    return <AgentGlyph visual={agentBrandVisual(art.id)} size={size} />
  }
  const inner = Math.round(size * 0.78)
  const Glyph = art.kind === 'glyph' ? GLYPHS[art.glyph] : null
  return (
    <span
      role="img"
      aria-label={art.name}
      className={cn(
        'bg-surface-raised inline-flex shrink-0 items-center justify-center rounded-[3px] ring-1 ring-black/6 ring-inset dark:ring-white/8',
        art.kind === 'logo' && art.lightTileInDark && 'dark:bg-white',
      )}
      style={{ width: size, height: size }}
    >
      {Glyph ? (
        <Glyph size={inner} className="text-fg-2" />
      ) : art.kind === 'logo' ? (
        <>
          <img
            src={dataUrl(art.light)}
            alt=""
            draggable={false}
            width={inner}
            height={inner}
            className={cn(art.dark && !art.lightTileInDark && 'dark:hidden')}
          />
          {art.dark && !art.lightTileInDark && (
            <img
              src={dataUrl(art.dark)}
              alt=""
              draggable={false}
              width={inner}
              height={inner}
              className="hidden dark:block"
            />
          )}
        </>
      ) : null}
    </span>
  )
}
