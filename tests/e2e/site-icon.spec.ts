import { test, expect } from './fixtures'
import { botBypassHeaders } from './support/bot-bypass'

/**
 * The only icon the page offers is the WordPress Site Icon, served by /icon and /apple-icon. A
 * second, bundled favicon.ico used to be advertised next to it, so a browser could pick the
 * generic Next.js icon instead. Asserts what the page head and the wire say.
 */
const token = process.env.BOT_BYPASS_TOKEN

async function get(baseURL: string | undefined, path: string) {
  const url = new URL(path, baseURL ?? 'http://localhost:3001')
  return fetch(url, { headers: botBypassHeaders(url.href, baseURL, token) })
}

test.describe('the site icon', () => {
  test('the page head offers only the WordPress Site Icon routes', async ({ baseURL }) => {
    const html = await (await get(baseURL, '/')).text()
    const hrefs = [...html.matchAll(/<link[^>]*rel="(?:shortcut )?icon"[^>]*href="([^"]+)"/g)].map(
      (match) => match[1],
    )
    const touchHrefs = [...html.matchAll(/<link[^>]*rel="apple-touch-icon"[^>]*href="([^"]+)"/g)].map(
      (match) => match[1],
    )

    expect(hrefs.length).toBeGreaterThan(0)
    for (const href of hrefs) expect(href).toMatch(/^\/icon(\?|$)/)
    for (const href of touchHrefs) expect(href).toMatch(/^\/apple-icon(\?|$)/)
  })

  test('no bundled favicon.ico is served', async ({ baseURL }) => {
    const response = await get(baseURL, '/favicon.ico')

    expect(response.status).toBe(404)
  })

  test('/icon is the Site Icon image, not the transparent fallback', async ({ baseURL }) => {
    const response = await get(baseURL, '/icon')
    const body = await response.arrayBuffer()

    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toMatch(/^image\//)
    // The fallback is a one-pixel PNG of well under 200 bytes.
    expect(body.byteLength).toBeGreaterThan(500)
  })
})
