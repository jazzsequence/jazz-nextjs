import { test, expect } from './fixtures'
import { botBypassHeaders } from './support/bot-bypass'

/**
 * WordPress served the RSS feeds at the public host and subscribers keep those URLs. This app
 * has no feed of its own, so next.config.ts redirects() sends every feed to the backend, which
 * still generates it. Asserts what is on the wire for each URL form, then follows one to the end
 * to prove the feed is real RSS and not a redirect to nowhere.
 *
 * Uses Node fetch: Playwright's `request` follows redirects, which would leave this app. Only
 * the path of Location is asserted for the target, since its host comes from WORDPRESS_BASE_URL.
 */
const token = process.env.BOT_BYPASS_TOKEN

async function probe(baseURL: string | undefined, path: string, init: RequestInit = {}) {
  const url = new URL(path, baseURL ?? 'http://localhost:3001')
  const response = await fetch(url, {
    redirect: 'manual',
    headers: botBypassHeaders(url.href, baseURL, token),
    ...init,
  })
  const location = response.headers.get('location')
  return {
    status: response.status,
    headers: response.headers,
    location: location ? new URL(location, url) : null,
    app: url,
  }
}

test.describe('RSS feed redirects', () => {
  const cases: Array<[string, string]> = [
    ['/feed', '/feed/'],
    ['/feed/atom', '/feed/atom/'],
    ['/comments/feed', '/comments/feed/'],
    ['/category/music/feed', '/category/music/feed/'],
    ['/2026/09/a-post/feed', '/2026/09/a-post/feed/'],
  ]

  for (const [requested, expected] of cases) {
    test(`${requested} redirects to ${expected} on the backend`, async ({ baseURL }) => {
      const { status, location, app } = await probe(baseURL, requested)

      expect(status).toBe(307)
      expect(location).not.toBeNull()
      expect(location!.pathname).toBe(expected)
      expect(location!.origin).not.toBe(app.origin)
    })
  }

  test('redirects the older query-string form /?feed=rss2', async ({ baseURL }) => {
    const { status, location } = await probe(baseURL, '/?feed=rss2')

    expect(status).toBe(307)
    expect(location!.pathname).toBe('/')
    expect(location!.searchParams.get('feed')).toBe('rss2')
  })

  test('keeps the query string, so a paged feed still pages', async ({ baseURL }) => {
    const { location } = await probe(baseURL, '/feed?paged=2')

    expect(location!.searchParams.get('paged')).toBe('2')
  })

  test('is not given the year-long CDN cache headers, so a moved backend is never served stale', async ({
    baseURL,
  }) => {
    const { headers } = await probe(baseURL, '/feed')

    expect(headers.get('surrogate-control')).toBeNull()
    expect(headers.get('cache-control') ?? '').not.toMatch(/s-maxage/)
  })

  test('ends in real RSS when followed', async ({ baseURL }) => {
    const url = new URL('/feed', baseURL ?? 'http://localhost:3001')
    const response = await fetch(url, {
      headers: botBypassHeaders(url.href, baseURL, token),
    })

    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toMatch(/xml/)
    expect(await response.text()).toContain('<rss')
  })

  test('does not take over a page that merely has "feed" in its name', async ({ baseURL }) => {
    const { status } = await probe(baseURL, '/feedback')

    // /feedback is not a feed URL: whatever the app does with it, it is not a redirect.
    expect(status).not.toBe(307)
  })
})
