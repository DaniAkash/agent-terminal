import { describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { RADIUS } from './tokens.geometry'
import { TYPE_SCALE } from './tokens.type'

const root = join(import.meta.dir, '..', '..', '..', '..')

function declared(css: string, name: string): string | undefined {
  return new RegExp(`${name}:\\s*([^;]+);`).exec(css)?.[1]?.trim()
}

function kebab(key: string): string {
  return key.replace(/([a-z])([A-Z])/g, '$1-$2').toLowerCase()
}

/** Static scales each app writes in its own `@theme`, held to the token module. */
function expectTypeScale(css: string) {
  for (const [key, step] of Object.entries(TYPE_SCALE)) {
    const name = `--text-${kebab(key)}`
    expect({ name, size: declared(css, name) }).toEqual({
      name,
      size: `${step.size}px`,
    })
    expect({ name, lh: declared(css, `${name}--line-height`) }).toEqual({
      name,
      lh: `${step.lineHeight}px`,
    })
  }
}

function expectRadiusScale(css: string) {
  for (const key of ['xs', 'sm', 'md', 'lg'] as const) {
    const name = `--radius-${key}`
    expect({ name, value: declared(css, name) }).toEqual({
      name,
      value: `${RADIUS[key]}px`,
    })
  }
}

describe('token parity', () => {
  test('the desktop type and radius scales match the token module', async () => {
    const css = await Bun.file(join(root, 'apps/desktop/src/index.css')).text()
    expectTypeScale(css)
    expectRadiusScale(css)
  })

  test('the companion type and radius scales match the token module', async () => {
    const css = await Bun.file(join(root, 'apps/companion/global.css')).text()
    expectTypeScale(css)
    expectRadiusScale(css)
  })
})
