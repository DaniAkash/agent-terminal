import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { addRetinaImageSizes, readStaticFile, webpSize } from './image-size'

describe('addRetinaImageSizes', () => {
  test('draws a 2x docs screenshot at half its pixel size', () => {
    const html = addRetinaImageSizes(
      '<img src="/screenshots/program-icons/hover-stack-dark@2x.webp" alt="Row">',
      readStaticFile,
    )
    assert.equal(
      html,
      '<img src="/screenshots/program-icons/hover-stack-dark@2x.webp" width="243" height="70" alt="Row">',
    )
  })

  test('leaves other images and missing files alone', () => {
    const html =
      '<img src="/screenshots/hero-dark.webp" alt=""><img src="/screenshots/missing@2x.webp" alt="">'
    assert.equal(addRetinaImageSizes(html, readStaticFile), html)
  })
})

describe('webpSize', () => {
  test('reads lossy and extended WebP headers', () => {
    const hero = readStaticFile('/screenshots/hero-dark.webp')
    assert.ok(hero)
    assert.deepEqual(webpSize(hero), { width: 2400, height: 1538 })
    const phone = readStaticFile('/screenshots/companion-ios-claude-dark.webp')
    assert.ok(phone)
    assert.deepEqual(webpSize(phone), { width: 1000, height: 2044 })
  })

  test('rejects a file that is not WebP', () => {
    assert.equal(
      webpSize(new TextEncoder().encode('not an image at all, honestly')),
      null,
    )
  })
})
