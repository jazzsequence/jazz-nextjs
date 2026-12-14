import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'

/**
 * Every WordPress fetcher must derive its URL from the one WORDPRESS_BASE_URL, with its REST
 * path fixed in code. The value is deliberately scheme-less here: it is the form the variable
 * is expected to be set in, and the one that used to break (`WORDPRESS_API_URL` and
 * `GC_API_URL` were concatenated as literal prefixes, so a bare host built an invalid URL).
 *
 * The base URL is read when each module is evaluated, so every test stubs the env and
 * re-imports the module under test.
 */

const BASE = 'app.example.com'
const ORIGIN = `https://${BASE}`

let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
  fetchMock = vi.fn(async () => new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } }))
  vi.stubGlobal('fetch', fetchMock)
  // Empty string, not undefined: stubEnv('X', '') is falsy to `||`, so a developer's shell
  // cannot leak a legacy variable into the test.
  vi.stubEnv('WORDPRESS_BASE_URL', BASE)
  vi.stubEnv('WORDPRESS_API_URL', '')
  vi.stubEnv('GC_API_URL', '')
  vi.resetModules()
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

/** Run the fetcher, ignore whatever it does with the stubbed response, return the URLs fetched. */
async function fetchedUrls(run: () => Promise<unknown>): Promise<string[]> {
  await run().catch(() => undefined)
  return fetchMock.mock.calls.map(([input]) => String(input))
}

describe('src/lib/wordpress fetchers follow WORDPRESS_BASE_URL', () => {
  it('client.ts fetches wp/v2 resources from the backend', async () => {
    const { fetchPosts } = await import('@/lib/wordpress/client')
    const urls = await fetchedUrls(() => fetchPosts('posts'))
    expect(urls.length).toBeGreaterThan(0)
    expect(urls[0]).toMatch(new RegExp(`^${ORIGIN}/wp-json/wp/v2/posts`))
  })

  it('client.ts fetches the games collection from gc/v1 on the same backend', async () => {
    const { fetchGames } = await import('@/lib/wordpress/client')
    const urls = await fetchedUrls(() => fetchGames())
    expect(urls[0]).toMatch(new RegExp(`^${ORIGIN}/wp-json/gc/v1/games`))
  })

  it('comments.ts fetches comments from the backend', async () => {
    const { fetchComments } = await import('@/lib/wordpress/comments')
    const urls = await fetchedUrls(() => fetchComments(1))
    expect(urls[0]).toMatch(new RegExp(`^${ORIGIN}/wp-json/wp/v2/comments\\?`))
  })

  it('greeting.ts fetches the block and the audiences from the backend', async () => {
    const { fetchGreetingData } = await import('@/lib/wordpress/greeting')
    const urls = await fetchedUrls(() => fetchGreetingData())
    expect(urls).toContain(`${ORIGIN}/wp-json/wp/v2/blocks/16738`)
    expect(urls).toContain(`${ORIGIN}/wp-json/accelerate/v1/audiences`)
  })

  it('site-info.ts fetches the REST root from the backend', async () => {
    const { fetchSiteInfo } = await import('@/lib/wordpress/site-info')
    const urls = await fetchedUrls(() => fetchSiteInfo())
    expect(urls[0]).toBe(`${ORIGIN}/wp-json`)
  })
})
