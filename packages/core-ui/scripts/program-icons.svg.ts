/**
 * Turning a fetched logo into markup that is safe to ship and draw.
 */
export function fail(message: string): never {
  throw new Error(message)
}

/** Turn simple `.class{prop:value}` rules into attributes on their elements. */
function inlineStyles(svg: string): string {
  const rules = new Map<string, string>()
  const styles = svg.match(/<style[^>]*>([\s\S]*?)<\/style>/g) ?? []
  for (const block of styles) {
    const body = block.replace(/<\/?style[^>]*>/g, '')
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
  return svg
    .replace(/<style[^>]*>[\s\S]*?<\/style>/g, '')
    .replace(/\sclass="([^"]*)"/g, (_, classes: string) => {
      const attrs = classes
        .split(/\s+/)
        .map((c) => rules.get(c) ?? '')
        .filter(Boolean)
        .join(' ')
      return attrs ? ` ${attrs}` : ''
    })
}

/**
 * A logo reduced to what a renderer needs, with nothing that can run or
 * reach out: no scripts, no foreign objects, no event attributes, no
 * external references. Ids are prefixed with the icon id so two logos'
 * gradients can never collide.
 */
export function sanitise(id: string, raw: string): string {
  let svg = raw
    .replace(/<\?xml[\s\S]*?\?>/g, '')
    .replace(/<!DOCTYPE[\s\S]*?>/g, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(title|desc|metadata)\b[\s\S]*?<\/\1>/g, '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, '')
    .replace(/\son\w+="[^"]*"/gi, '')
    .replace(/\s(?:xlink:)?href="(?!#)[^"]*"/g, '')
  svg = inlineStyles(svg)
  svg = svg
    .replace(/\sid="([^"]+)"/g, (_, v: string) => ` id="${id}-${v}"`)
    .replace(/url\(#([^)]+)\)/g, (_, v: string) => `url(#${id}-${v})`)
    .replace(
      /((?:xlink:)?href)="#([^"]+)"/g,
      (_, a: string, v: string) => `${a}="#${id}-${v}"`,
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

function minify(svg: string): string {
  return svg
    .replace(/>\s+</g, '><')
    .replace(/\s+/g, ' ')
    .replace(/(\d+\.\d)\d+/g, '$1')
    .replace(/(?<![\d.])0\.(\d)/g, '.$1')
    .replace(/(\d)\.0(?!\d)/g, '$1')
    .replace(/\s*,\s*/g, ',')
    .replace(/(?<=[\d.])\s+(?=-)/g, '')
    .replace(/\s\/>/g, '/>')
    .trim()
}
