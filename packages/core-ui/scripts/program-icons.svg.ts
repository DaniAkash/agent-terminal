/**
 * Turning a fetched logo into markup that is safe to ship and draw.
 */
export function fail(message: string): never {
  throw new Error(message)
}

/**
 * Remove every match of `pattern`, again and again until nothing changes,
 * so a pattern split around another (`<scr<script>ipt>`) cannot survive
 * one pass.
 */
function stripAll(text: string, pattern: RegExp): string {
  let previous: string
  let next = text
  do {
    previous = next
    next = next.replace(pattern, '')
  } while (next !== previous)
  return next
}

const STYLE_BLOCK = /<style\b[^>]*>[\s\S]*?<\/style\b[^>]*>/gi

/** Turn simple `.class{prop:value}` rules into attributes on their elements. */
function inlineStyles(svg: string): string {
  const rules = new Map<string, string>()
  const styles = svg.match(STYLE_BLOCK) ?? []
  for (const block of styles) {
    const body = stripAll(block, /<\/?style\b[^>]*>/gi)
    for (const [, cls, decls] of body.matchAll(/\.([\w-]+)\s*\{([^}]*)\}/g)) {
      const attrs = (decls ?? '')
        .split(';')
        .map((d) => d.split(':').map((p) => p.trim()))
        .filter(([prop, value]) => prop && value)
        .map(([prop, value]) => `${prop}="${value}"`)
        .join(' ')
      rules.set(cls ?? '', attrs)
    }
  }
  return stripAll(stripAll(svg, STYLE_BLOCK), /<\/?style\b[^>]*>/gi).replace(
    /\sclass="([^"]*)"/g,
    (_, classes: string) => {
      const attrs = classes
        .split(/\s+/)
        .map((c) => rules.get(c) ?? '')
        .filter(Boolean)
        .join(' ')
      return attrs ? ` ${attrs}` : ''
    },
  )
}

/** An id reduced to characters every SVG renderer resolves (no `:`). */
function safeId(value: string): string {
  return value.replace(/[^\w-]/g, '_')
}

/**
 * What `sanitise` removes. Editor attributes (sketch:type and the like)
 * lose their namespace declaration when the root is rewritten, which
 * makes the whole logo fail to parse, so only xlink is kept; it is
 * declared below.
 */
const STRIP: readonly RegExp[] = [
  /<\?xml[\s\S]*?\?>/gi,
  /<!DOCTYPE[^>]*>/gi,
  /<!--[\s\S]*?-->/g,
  /<(title|desc|description|metadata)\b[^>]*>[\s\S]*?<\/\1\b[^>]*>/gi,
  /\s(?!xlink:|xmlns)[a-zA-Z]+:[\w-]+\s*=\s*("[^"]*"|'[^']*')/g,
  /<script\b[^>]*>[\s\S]*?<\/script\b[^>]*>/gi,
  /<\/?script\b[^>]*>/gi,
  /<foreignObject\b[^>]*>[\s\S]*?<\/foreignObject\b[^>]*>/gi,
  /<\/?foreignObject\b[^>]*>/gi,
  /\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi,
  /\s(?:xlink:)?href\s*=\s*("(?!#)[^"]*"|'(?!#)[^']*')/gi,
]

/**
 * A logo reduced to what a renderer needs, with nothing that can run or
 * reach out: no scripts, no foreign objects, no event attributes, no
 * external references. Ids are prefixed with the icon id so two logos'
 * gradients can never collide.
 */
export function sanitise(id: string, raw: string): string {
  let svg = STRIP.reduce(stripAll, raw)
  svg = inlineStyles(svg)
  svg = svg
    .replace(/\sid="([^"]+)"/g, (_, v: string) => ` id="${id}-${safeId(v)}"`)
    .replace(/url\(#([^)]+)\)/g, (_, v: string) => `url(#${id}-${safeId(v)})`)
    .replace(
      /((?:xlink:)?href)="#([^"]+)"/g,
      (_, a: string, v: string) => `${a}="#${id}-${safeId(v)}"`,
    )
  const root = svg.match(/<svg\b[^>]*>/)?.[0] ?? fail(`${id}: no <svg> element`)
  const viewBox =
    root.match(/\sviewBox="([^"]+)"/)?.[1] ??
    (() => {
      const w = root.match(/\swidth="([\d.]+)/)?.[1]
      const h = root.match(/\sheight="([\d.]+)/)?.[1]
      return w && h ? `0 0 ${w} ${h}` : fail(`${id}: no viewBox`)
    })()
  const usesXlink = /xlink:href=/.test(svg)
  const keep = [
    ...root.matchAll(
      /\s(fill|fill-rule|clip-rule|stroke|stroke-width|stroke-linecap|stroke-linejoin)="[^"]*"/g,
    ),
  ]
    .map((m) => m[0])
    .join('')
  const rootOut = `<svg xmlns="http://www.w3.org/2000/svg"${usesXlink ? ' xmlns:xlink="http://www.w3.org/1999/xlink"' : ''} viewBox="${viewBox}"${keep}>`
  return minify(svg.replace(root, rootOut))
}

const NUMBER = /-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi

/**
 * A number rounded to the decimals its logo's size needs, with no leading
 * or trailing zeros. A 24 unit glyph keeps two decimals; a 600 unit logo
 * keeps whole numbers, the same error relative to the drawing.
 */
function shortNumber(token: string, decimals: number): string {
  const rounded = Number(Number(token).toFixed(decimals))
  const text = String(Object.is(rounded, -0) ? 0 : rounded)
  return text.replace(/^(-?)0\./, '$1.')
}

/**
 * Path data with every number rounded to two decimals. Numbers are
 * re-joined so none can run into its neighbour: `1` then `.5` needs a
 * space, `1.5` then `.5` does not. A path with an arc command is left as
 * it is, because arc flags may be packed without separators.
 */
function shortPath(d: string, decimals: number): string {
  if (/[aA]/.test(d)) return d.trim()
  let out = ''
  let last = ''
  for (const [token] of d.matchAll(
    /[a-zA-Z]|-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi,
  )) {
    const t = /^[a-zA-Z]$/.test(token) ? token : shortNumber(token, decimals)
    const isNumber = !/^[a-zA-Z]$/.test(t)
    const glued =
      !isNumber ||
      /[a-zA-Z]$/.test(last) ||
      last === '' ||
      t.startsWith('-') ||
      (t.startsWith('.') && last.includes('.') && !/[eE]/.test(last))
    out += glued ? t : ` ${t}`
    last = isNumber ? t : t
  }
  return out
}

function shortPoints(points: string, decimals: number): string {
  return (points.match(NUMBER) ?? [])
    .map((n) => shortNumber(n, decimals))
    .join(' ')
}

function decimalsFor(svg: string): number {
  const box =
    svg
      .match(/viewBox="([^"]+)"/)?.[1]
      ?.split(/[\s,]+/)
      .map(Number) ?? []
  const size = Math.max(box[2] ?? 0, box[3] ?? 0)
  if (size >= 500) return 0
  return size >= 50 ? 1 : 2
}

function minify(svg: string): string {
  const decimals = decimalsFor(svg)
  return svg
    .replace(/>\s+</g, '><')
    .replace(/\s+/g, ' ')
    .replace(
      /\sd="([^"]*)"/g,
      (_, d: string) => ` d="${shortPath(d, decimals)}"`,
    )
    .replace(
      /\spoints="([^"]*)"/g,
      (_, p: string) => ` points="${shortPoints(p, decimals)}"`,
    )
    .replace(/\s\/>/g, '/>')
    .trim()
}
