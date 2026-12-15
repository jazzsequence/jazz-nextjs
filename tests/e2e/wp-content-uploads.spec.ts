import { test, expect } from './fixtures'
import { botBypassHeaders } from './support/bot-bypass'

/**
 * Post content and stored featured-image URLs point at the public site host
 * (https://jazzsequence.com/wp-content/uploads/...). This app serves that host, so it fetches
 * uploads from the WordPress backend (app/wp-content/uploads, via proxyUpload).
 *
 * Asserts what is on the wire, against the real backend: actual image bytes and headers, not
 * just a 200. A mocked fetch cannot catch the failure this guards against: a next.config
 * rewrite, which forwards the visitor's headers, was shadowing the handler and got a 403 from
 * the backend's Cloudflare zone once Pantheon's edge added CF-Connecting-IP.
 *
 * Uses Node fetch for the same reason the login-redirect spec does: full control over headers
 * and no redirect following.
 */
const token = process.env.BOT_BYPASS_TOKEN

// A 2010 upload that the backend serves directly.
const UPLOAD = '/wp-content/uploads/2010/06/empire-ave-mysql.jpg'

async function probe(baseURL: string | undefined, path: string, init: RequestInit = {}) {
  const url = new URL(path, baseURL ?? 'http://localhost:3001')
  return fetch(url, {
    redirect: 'manual',
    ...init,
    headers: { ...botBypassHeaders(url.href, baseURL, token), ...(init.headers as Record<string, string>) },
  })
}

test.describe('/wp-content/uploads proxy', () => {
  test('serves the real image bytes with the backend content type', async ({ baseURL }) => {
    const response = await probe(baseURL, UPLOAD)

    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('image/jpeg')

    const bytes = new Uint8Array(await response.arrayBuffer())
    expect(bytes.length).toBeGreaterThan(1000)
    // JPEG start-of-image marker: proves the body is the file, not an error page.
    expect([...bytes.slice(0, 3)]).toEqual([0xff, 0xd8, 0xff])
  })

  test('is not blocked by headers the edge adds in front of the app', async ({ baseURL }) => {
    // The backend's Cloudflare zone rejects any request carrying CF-Connecting-IP with a 403.
    const response = await probe(baseURL, UPLOAD, {
      headers: { 'cf-connecting-ip': '203.0.113.9', cookie: 'wordpress_logged_in=not-a-real-session' },
    })

    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('image/jpeg')
  })

  test('keeps the backend cache validators and does not leak cookies', async ({ baseURL }) => {
    const response = await probe(baseURL, UPLOAD)

    expect(response.headers.get('etag')).toBeTruthy()
    expect(response.headers.get('last-modified')).toBeTruthy()
    expect(response.headers.get('cache-control')).toContain('max-age')
    expect(response.headers.get('x-content-type-options')).toBe('nosniff')
    expect(response.headers.has('set-cookie')).toBe(false)
  })

  test('answers a conditional request with 304', async ({ baseURL }) => {
    const first = await probe(baseURL, UPLOAD)
    const etag = first.headers.get('etag')
    expect(etag).toBeTruthy()

    const second = await probe(baseURL, UPLOAD, { headers: { 'if-none-match': etag! } })
    expect(second.status).toBe(304)
  })

  test('answers a range request with 206, for audio, video and resumable downloads', async ({ baseURL }) => {
    const response = await probe(baseURL, UPLOAD, { headers: { range: 'bytes=0-9' } })

    expect(response.status).toBe(206)
    expect(response.headers.get('content-range')).toMatch(/^bytes 0-9\//)
    expect((await response.arrayBuffer()).byteLength).toBe(10)
  })

  test('404s for a file that does not exist', async ({ baseURL }) => {
    const response = await probe(baseURL, '/wp-content/uploads/2010/06/this-file-does-not-exist.jpg')
    expect(response.status).toBe(404)
  })

  test('does not serve plugin or theme files', async ({ baseURL }) => {
    for (const path of ['/wp-content/plugins/akismet/readme.txt', '/wp-content/themes/artbox/style.css']) {
      const response = await probe(baseURL, path)
      expect(response.status, path).toBe(404)
      expect(response.headers.get('content-type') ?? '', path).not.toMatch(/text\/plain|text\/css/)
    }
  })

  test('refuses methods other than GET and HEAD', async ({ baseURL }) => {
    const response = await probe(baseURL, UPLOAD, { method: 'POST' })
    expect(response.status).toBe(405)
  })
})
