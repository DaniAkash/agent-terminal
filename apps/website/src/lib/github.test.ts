import assert from 'node:assert/strict'
import { afterEach, beforeEach, describe, test } from 'node:test'
import { fetchGitHub } from './github'

const RELEASES =
  'https://api.github.com/repos/DaniAkash/agent-terminal/releases'

function fakeCache() {
  const entries = new Map<string, Response>()
  const cache = {
    match: async (key: string) => entries.get(key)?.clone(),
    put: async (key: string, response: Response) => {
      entries.set(key, response)
    },
  }
  Object.defineProperty(globalThis, 'caches', {
    configurable: true,
    value: { default: cache },
  })
  return entries
}

function fakeFetch(responses: (() => Response)[]) {
  const calls: Headers[] = []
  const fetch = async (_url: string | URL | Request, init?: RequestInit) => {
    calls.push(new Headers(init?.headers))
    const next = responses.shift()
    assert.ok(next, 'unexpected GitHub request')
    return next()
  }
  return { calls, fetch: fetch as typeof globalThis.fetch }
}

const realNow = Date.now
let now = realNow()

function advanceMinutes(minutes: number) {
  now += minutes * 60_000
}

beforeEach(() => {
  now = realNow()
  Date.now = () => now
})

afterEach(() => {
  Date.now = realNow
  Reflect.deleteProperty(globalThis, 'caches')
})

describe('GitHub API requests', () => {
  test('identify the site with a User-Agent', async () => {
    const { calls, fetch } = fakeFetch([() => Response.json([])])
    await fetchGitHub(fetch, RELEASES)
    assert.equal(calls[0].get('User-Agent'), 'agent-terminal.org')
    assert.equal(calls[0].get('Accept'), 'application/vnd.github+json')
  })

  test('work without an edge cache', async () => {
    const { calls, fetch } = fakeFetch([
      () => Response.json([{ tag_name: 'v1' }]),
      () => Response.json([{ tag_name: 'v2' }]),
    ])
    await fetchGitHub(fetch, RELEASES)
    const second = await fetchGitHub(fetch, RELEASES)
    assert.deepEqual(await second.json(), [{ tag_name: 'v2' }])
    assert.equal(calls.length, 2)
  })

  test('serve a successful response from the edge cache', async () => {
    fakeCache()
    const { calls, fetch } = fakeFetch([
      () =>
        Response.json([{ tag_name: 'v1' }], {
          headers: { Link: '<next>; rel="next"' },
        }),
    ])
    await fetchGitHub(fetch, RELEASES)
    const cached = await fetchGitHub(fetch, RELEASES)
    assert.deepEqual(await cached.json(), [{ tag_name: 'v1' }])
    assert.equal(cached.headers.get('Link'), '<next>; rel="next"')
    assert.equal(calls.length, 1)
  })

  test('retry after a failed response instead of caching it', async () => {
    const entries = fakeCache()
    const { calls, fetch } = fakeFetch([
      () => new Response('forbidden', { status: 403 }),
      () => Response.json([{ tag_name: 'v1' }]),
    ])
    assert.equal((await fetchGitHub(fetch, RELEASES)).status, 403)
    assert.equal(entries.size, 0)
    assert.equal((await fetchGitHub(fetch, RELEASES)).status, 200)
    assert.equal(calls.length, 2)
  })

  test('refresh the cached response after five minutes', async () => {
    fakeCache()
    const { calls, fetch } = fakeFetch([
      () => Response.json([{ tag_name: 'v1' }]),
      () => Response.json([{ tag_name: 'v2' }]),
    ])
    await fetchGitHub(fetch, RELEASES)
    advanceMinutes(4)
    assert.deepEqual(await (await fetchGitHub(fetch, RELEASES)).json(), [
      { tag_name: 'v1' },
    ])
    advanceMinutes(2)
    assert.deepEqual(await (await fetchGitHub(fetch, RELEASES)).json(), [
      { tag_name: 'v2' },
    ])
    assert.equal(calls.length, 2)
  })

  test('serve the last good response when a refresh fails', async () => {
    const entries = fakeCache()
    const { calls, fetch } = fakeFetch([
      () =>
        Response.json([{ tag_name: 'v1' }], {
          headers: { Link: '<next>; rel="next"' },
        }),
      () => new Response('rate limited', { status: 403 }),
      () => {
        throw new DOMException('timed out', 'TimeoutError')
      },
    ])
    await fetchGitHub(fetch, RELEASES)
    advanceMinutes(10)
    const afterForbidden = await fetchGitHub(fetch, RELEASES)
    assert.equal(afterForbidden.status, 200)
    assert.deepEqual(await afterForbidden.json(), [{ tag_name: 'v1' }])
    assert.equal(afterForbidden.headers.get('Link'), '<next>; rel="next"')
    const afterTimeout = await fetchGitHub(fetch, RELEASES)
    assert.deepEqual(await afterTimeout.json(), [{ tag_name: 'v1' }])
    assert.equal(calls.length, 3)
    assert.equal(entries.size, 1)
  })

  test('surface a failed request when nothing is cached', async () => {
    fakeCache()
    const { fetch } = fakeFetch([
      () => {
        throw new DOMException('timed out', 'TimeoutError')
      },
    ])
    await assert.rejects(fetchGitHub(fetch, RELEASES), { name: 'TimeoutError' })
  })
})
