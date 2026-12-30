import { readFileSync } from 'node:fs'
import { join } from 'node:path'

export type ImageSize = { width: number; height: number }

/** The pixel size from a WebP file header (lossy, lossless or extended). */
export function webpSize(bytes: Uint8Array): ImageSize | null {
  const ascii = (start: number, end: number) =>
    String.fromCharCode(...bytes.subarray(start, end))
  if (bytes.length < 30 || ascii(0, 4) !== 'RIFF' || ascii(8, 12) !== 'WEBP') {
    return null
  }
  const u24 = (at: number) =>
    bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16)
  const chunk = ascii(12, 16)
  if (chunk === 'VP8X') {
    return { width: u24(24) + 1, height: u24(27) + 1 }
  }
  if (chunk === 'VP8 ') {
    return {
      width: (bytes[26] | (bytes[27] << 8)) & 0x3fff,
      height: (bytes[28] | (bytes[29] << 8)) & 0x3fff,
    }
  }
  if (chunk === 'VP8L') {
    const bits =
      bytes[21] | (bytes[22] << 8) | (bytes[23] << 16) | (bytes[24] << 24)
    return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 }
  }
  return null
}

// Docs screenshots are captured at 2x and named `*@2x.webp`; drawing them at
// half their pixel size keeps them sharp and stops the page shifting as they load.
export function addRetinaImageSizes(
  html: string,
  read: (src: string) => Uint8Array | null,
): string {
  return html.replace(/<img src="(\/[^"]+@2x\.webp)"/g, (tag, src: string) => {
    const bytes = read(src)
    const size = bytes ? webpSize(bytes) : null
    if (!size) return tag
    return `${tag} width="${Math.round(size.width / 2)}" height="${Math.round(size.height / 2)}"`
  })
}

export function readStaticFile(src: string): Uint8Array | null {
  try {
    return readFileSync(join(process.cwd(), 'static', src))
  } catch {
    return null
  }
}
