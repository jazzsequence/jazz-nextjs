import { test, expect } from './fixtures'
import { botBypassHeaders } from './support/bot-bypass'

/**
 * robots.txt and the sitemap name the public site, whatever host this app is being reached on.
 * Search engines reject a sitemap that lists another host's URLs, and Pantheon once had
 * NEXT_PUBLIC_SITE_URL set to the pre-migration host (next.jazzsequence.com), which put that host
 * in both. Asserts what is on the wire.
 *
 * Uses Node fetch with the bot-bypass headers, like the other request specs.
 */
const token = process.env.BOT_BYPASS_TOKEN
const PUBLIC_SITE = 'https://jazzsequence.com'

async function get(baseURL: string | undefined, path: string) {
  const url = new URL(path, baseURL ?? 'http://localhost:3001')
  return fetch(url, { headers: botBypassHeaders(url.href, baseURL, token) })
}

test.describe('the public site address in robots.txt and the sitemap', () => {
  test('robots.txt points at the sitemap on the public site', async ({ baseURL }) => {
    const response = await get(baseURL, '/robots.txt')

    expect(response.status).toBe(200)
    expect(await response.text()).toContain(`Sitemap: ${PUBLIC_SITE}/sitemap.xml`)
  })

  test('the sitemap lists only URLs on the public site', async ({ baseURL }) => {
    const response = await get(baseURL, '/sitemap.xml')

    expect(response.status).toBe(200)
    const locs = [...(await response.text()).matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1])
    expect(locs.length).toBeGreaterThan(0)
    expect(locs.filter((loc) => !loc.startsWith(`${PUBLIC_SITE}/`))).toEqual([])
  })
})
