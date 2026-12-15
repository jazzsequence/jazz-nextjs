import { describe, it, expect } from 'vitest'
import nextConfig from '../../next.config'

/**
 * Validates that next.config.ts correctly sets Surrogate-Control headers
 * for Pantheon GCDN (Fastly) edge caching.
 *
 * Fastly uses Surrogate-Control for its own TTL decisions and strips it
 * before forwarding to the browser — so this is only testable at the config
 * level, not via HTTP response inspection through the CDN.
 */
describe('next.config.ts headers()', () => {
  it('sets Surrogate-Control: max-age=31536000 for page routes', async () => {
    const headers = await nextConfig.headers!()
    const rule = headers.find(h =>
      h.source.includes('(?!api') &&
      h.source.includes('_next') &&
      h.source.includes('search')
    )
    expect(rule).toBeDefined()
    const sc = rule!.headers.find(h => h.key === 'Surrogate-Control')
    expect(sc?.value).toBe('max-age=31536000')
  })

  it('sets Cache-Control: s-maxage=31536000 for page routes', async () => {
    // Needed as a fallback: Next.js skips assigning no-store when Cache-Control
    // is already present (checked in app-page.js before rendering). This ensures
    // any route that remains dynamic still gets cacheable headers at the CDN.
    const headers = await nextConfig.headers!()
    const rule = headers.find(h =>
      h.source.includes('(?!api') &&
      h.source.includes('_next') &&
      h.source.includes('search')
    )
    expect(rule).toBeDefined()
    const cc = rule!.headers.find(h => h.key === 'Cache-Control')
    expect(cc?.value).toMatch(/s-maxage=/)
  })

  it('excludes /api routes from Surrogate-Control', async () => {
    const headers = await nextConfig.headers!()
    const rule = headers.find(h => h.headers.some(h => h.key === 'Surrogate-Control'))
    expect(rule).toBeDefined()
    // Negative lookahead excludes api paths
    expect(rule!.source).toContain('(?!api')
  })

  it('excludes /search from Surrogate-Control', async () => {
    const headers = await nextConfig.headers!()
    const rule = headers.find(h => h.headers.some(h => h.key === 'Surrogate-Control'))
    expect(rule!.source).toContain('search')
  })

  it('excludes proxied /wp-content media from the page TTL', async () => {
    // The rule is for HTML pages. Uploads proxied from the backend keep the backend's own cache
    // headers instead of being forced to a year at the edge.
    const headers = await nextConfig.headers!()
    const rule = headers.find(h => h.headers.some(h => h.key === 'Surrogate-Control'))
    expect(rule!.source).toContain('wp-content')
  })

  it('excludes /_next internals from Surrogate-Control', async () => {
    const headers = await nextConfig.headers!()
    const rule = headers.find(h => h.headers.some(h => h.key === 'Surrogate-Control'))
    expect(rule!.source).toContain('_next')
  })

  // The federation URLs are answered by the proxy and must never be given the year-long page TTL:
  // webfinger and the inbox are per-request, and /@name serves actor JSON to a fediverse server
  // and a redirect to a browser from the same URL. The rule's `source` is a regular expression,
  // so apply it to real paths instead of looking for substrings.
  describe('which paths get the page TTL', () => {
    const appliesTo = async (path: string) => {
      const headers = await nextConfig.headers!()
      const rule = headers.find(h => h.headers.some(h => h.key === 'Surrogate-Control'))
      return new RegExp(`^${rule!.source}$`).test(path)
    }

    it.each([
      '/.well-known/webfinger',
      '/.well-known/nodeinfo',
      '/wp-json/activitypub/1.0/actors/0/inbox',
      '/@jazzsequence',
      '/activitypub/profile/jazzsequence',
      '/activitypub/author/0',
    ])('does not apply to %s', async (path) => {
      expect(await appliesTo(path)).toBe(false)
    })

    it.each(['/', '/posts/hello', '/about', '/category/music', '/games', '/page/2'])(
      'still applies to the page %s',
      async (path) => {
        expect(await appliesTo(path)).toBe(true)
      },
    )
  })

  // `/?author=0` is the actor's id, so it answers ActivityPub JSON to a fediverse server and the
  // home page to a browser at one URL. The home page matches the page TTL above, so the author
  // form needs its own rule, after it, or the edge would cache whichever variant arrives first.
  describe('the actor id /?author=N', () => {
    it('is never edge-cached, and the rule comes after the page TTL so it wins', async () => {
      const headers = await nextConfig.headers!()
      const ttlIndex = headers.findIndex(h => h.headers.some(h => h.key === 'Surrogate-Control' && h.value !== 'no-store'))
      const rule = headers.find(h => h.source === '/' && h.has?.some(m => m.type === 'query' && m.key === 'author'))
      expect(rule).toBeDefined()
      expect(headers.indexOf(rule!)).toBeGreaterThan(ttlIndex)
      expect(rule!.headers).toEqual(
        expect.arrayContaining([
          { key: 'Surrogate-Control', value: 'no-store' },
          { key: 'Cache-Control', value: 'no-store' },
        ]),
      )
    })
  })
})
