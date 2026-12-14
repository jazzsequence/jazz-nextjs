import { test, expect } from './fixtures'
import { botBypassHeaders } from './support/bot-bypass'

/**
 * WordPress login/admin paths are redirected to the WordPress backend (next.config.ts
 * redirects()). Asserts what is on the wire: status, Location and cache headers.
 *
 * Uses Node fetch with redirect: 'manual' — neither Playwright's `request` nor the shared `api`
 * client can be told not to follow, and following would leave this app for the real WordPress.
 * Only the path of Location is asserted for the target, not its host: the host comes from
 * WORDPRESS_BASE_URL / WORDPRESS_API_URL, which differs per environment.
 */
const token = process.env.BOT_BYPASS_TOKEN

async function probe(baseURL: string | undefined, path: string) {
  const url = new URL(path, baseURL ?? 'http://localhost:3001')
  const response = await fetch(url, {
    redirect: 'manual',
    headers: botBypassHeaders(url.href, baseURL, token),
  })
  const location = response.headers.get('location')
  return {
    status: response.status,
    headers: response.headers,
    location: location ? new URL(location, url) : null,
    app: url,
  }
}

test.describe('WordPress login/admin redirects', () => {
  const cases: Array<[string, string]> = [
    ['/wp-login.php', '/wp-login.php'],
    ['/wp-signup.php', '/wp-signup.php'],
    ['/wp-admin', '/wp-admin'],
    ['/wp-admin/admin-ajax.php', '/wp-admin/admin-ajax.php'],
    ['/login', '/wp-login.php'],
    ['/admin', '/wp-admin/'],
    ['/dashboard', '/wp-admin/'],
  ]

  for (const [requested, expected] of cases) {
    test(`${requested} redirects to ${expected} on the backend`, async ({ baseURL }) => {
      const { status, location, app } = await probe(baseURL, requested)

      expect(status).toBe(307)
      expect(location).not.toBeNull()
      expect(location!.pathname).toBe(expected)
      // Left this app. Fails if the backend origin ever resolves to the frontend's own host,
      // which would be a redirect loop in production.
      expect(location!.origin).not.toBe(app.origin)
    })
  }

  test('passes the query string through (redirect_to, action, …)', async ({ baseURL }) => {
    const { location } = await probe(
      baseURL,
      '/wp-login.php?action=lostpassword&redirect_to=https%3A%2F%2Fjazzsequence.com%2Fwp-admin%2F',
    )

    expect(location!.searchParams.get('action')).toBe('lostpassword')
    expect(location!.searchParams.get('redirect_to')).toBe('https://jazzsequence.com/wp-admin/')
  })

  test('is not given the year-long CDN cache headers, so a moved backend is never served stale', async ({
    baseURL,
  }) => {
    const { headers } = await probe(baseURL, '/wp-login.php')

    expect(headers.get('surrogate-control')).toBeNull()
    expect(headers.get('cache-control') ?? '').not.toMatch(/s-maxage/)
  })
})
