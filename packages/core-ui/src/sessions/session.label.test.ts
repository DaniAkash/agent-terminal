import { describe, expect, test } from 'bun:test'
import { abbreviatePath } from './session.label'

const HOME = '/Users/dev'

/** Code points, which is the budget the function spends. */
function width(value: string): number {
  return [...value].length
}

describe('abbreviatePath', () => {
  test('a path inside the budget is returned untouched', () => {
    expect(abbreviatePath('/tmp/work', undefined, 42)).toBe('/tmp/work')
  })

  test('the home directory becomes a tilde', () => {
    expect(abbreviatePath(`${HOME}/code/app`, HOME, 42)).toBe('~/code/app')
    expect(abbreviatePath(HOME, HOME, 42)).toBe('~')
  })

  test('a sibling directory sharing the prefix is not under home', () => {
    // `/Users/developer` starts with `/Users/dev` as a string and is not
    // inside it as a path. Substituting there would claim a directory the
    // user does not have.
    expect(abbreviatePath('/Users/developer/code', HOME, 42)).toBe(
      '/Users/developer/code',
    )
  })

  test('a trailing slash is dropped rather than counted', () => {
    expect(abbreviatePath(`${HOME}/code/`, HOME, 42)).toBe('~/code')
    expect(abbreviatePath('/', undefined, 42)).toBe('/')
  })

  test('an over-long path loses its middle and keeps both ends', () => {
    const line = abbreviatePath(
      `${HOME}/Documents/Github/SomeOrg/control-center`,
      HOME,
      30,
    )
    expect(width(line)).toBeLessThanOrEqual(30)
    expect(line.startsWith('~/')).toBe(true)
    expect(line.endsWith('/control-center')).toBe(true)
    expect(line).toContain('…')
  })

  test('the ellipsis stands for something, never for nothing', () => {
    // A budget one short of the whole path must drop a real segment, not
    // replace the separator between two kept ones with an ellipsis.
    const whole = '~/a/bb/ccc/dddd'
    const line = abbreviatePath(`${HOME}/a/bb/ccc/dddd`, HOME, width(whole) - 1)
    expect(line).not.toContain('/a/')
  })

  test('a single segment over budget is cut from the start', () => {
    // There is no middle to drop, and the end is the part that names the
    // directory, so the front goes.
    const line = abbreviatePath(
      '/averyveryverylongdirectoryname',
      undefined,
      12,
    )
    expect(width(line)).toBe(12)
    expect(line.startsWith('…')).toBe(true)
    expect(line.endsWith('name')).toBe(true)
  })

  test('cuts on code points, so an emoji is never split in half', () => {
    const line = abbreviatePath('/🎧🎧🎧🎧🎧🎧🎧🎧', undefined, 5)
    expect(width(line)).toBe(5)
    expect(line).not.toContain('�')
    expect([...line].every((point) => point === '…' || point === '🎧')).toBe(
      true,
    )
  })

  test('no path is ever returned over budget', () => {
    const paths = [
      `${HOME}/Documents/Github/SomeOrg/control-center/apps/desktop/src`,
      '/a/b/c/d/e/f/g/h/i/j/k/l/m/n/o/p',
      '/one-extremely-long-single-segment-with-no-separators-at-all',
    ]
    for (const path of paths) {
      for (const budget of [6, 12, 20, 42]) {
        expect(width(abbreviatePath(path, HOME, budget))).toBeLessThanOrEqual(
          budget,
        )
      }
    }
  })
})
