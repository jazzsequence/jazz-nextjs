import { describe, it, expect } from 'vitest'
import nextConfig from '../../next.config'

/**
 * `/@name` and `/?author=N` are the ActivityPub actor's own URLs, and they are also ordinary web
 * URLs (a profile link, the home page). Only the request's Accept header tells them apart, which
 * a route handler cannot do for a path that is also a page, so next.config.ts rewrites to the
 * internal routes when a fediverse server asks for ActivityPub, and sends a browser to the site.
 */

type Matcher = { type: string; key?: string; value?: string }
type Rewrite = { source: string; destination: string; has?: Matcher[] }
type Redirect = { source: string; destination: string; permanent: boolean; missing?: Matcher[] }

const loadRewrites = async (): Promise<Rewrite[]> => {
  const rewrites = (await nextConfig.rewrites!()) as { beforeFiles: Rewrite[] }
  return rewrites.beforeFiles
}

// What a fediverse server sends (Mastodon: application/activity+json, application/ld+json).
const ACTIVITYPUB_ACCEPTS = [
  'application/activity+json',
  'application/ld+json; profile="https://www.w3.org/ns/activitystreams"',
  'application/activity+json, application/ld+json',
]
// What a browser, a feed reader or curl sends.
const WEB_ACCEPTS = ['text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8', '*/*', 'application/json']

const acceptMatcher = (rule: { has?: Matcher[]; missing?: Matcher[] }, field: 'has' | 'missing') =>
  rule[field]?.find((m) => m.type === 'header' && m.key === 'accept')

describe('next.config.ts rewrites()', () => {
  it('runs before the filesystem, so the web pages at the same URLs do not answer first', async () => {
    const rewrites = (await nextConfig.rewrites!()) as Record<string, unknown>
    expect(Array.isArray(rewrites.beforeFiles)).toBe(true)
  })

  describe('/@name', () => {
    it('is rewritten to the internal profile route for an ActivityPub Accept', async () => {
      const rule = (await loadRewrites()).find((r) => r.source === '/@:name')
      expect(rule?.destination).toBe('/activitypub/profile/:name')
      expect(acceptMatcher(rule!, 'has')).toBeDefined()
    })

    it.each(ACTIVITYPUB_ACCEPTS)('matches Accept: %s', async (accept) => {
      const rule = (await loadRewrites()).find((r) => r.source === '/@:name')
      expect(new RegExp(`^${acceptMatcher(rule!, 'has')!.value}$`).test(accept)).toBe(true)
    })

    it.each(WEB_ACCEPTS)('does not match Accept: %s', async (accept) => {
      const rule = (await loadRewrites()).find((r) => r.source === '/@:name')
      expect(new RegExp(`^${acceptMatcher(rule!, 'has')!.value}$`).test(accept)).toBe(false)
    })
  })

  describe('/?author=N', () => {
    const authorRule = async () =>
      (await loadRewrites()).find((r) => r.source === '/' && r.has?.some((m) => m.key === 'author'))

    it('is rewritten to the internal author route for an ActivityPub Accept', async () => {
      const rule = await authorRule()
      expect(rule?.destination).toBe('/activitypub/author/:author')
      expect(acceptMatcher(rule!, 'has')).toBeDefined()
    })

    it('captures only a numeric id, so nothing else reaches the backend path', async () => {
      const matcher = (await authorRule())!.has!.find((m) => m.key === 'author')!
      expect(matcher.type).toBe('query')
      const re = new RegExp(`^${matcher.value}$`)
      expect(re.test('0')).toBe(true)
      expect(re.test('12')).toBe(true)
      expect(re.test('1/../x')).toBe(false)
      expect(re.test('abc')).toBe(false)
      expect(re.test('')).toBe(false)
    })

    it('does not rewrite the home page when there is no author query', async () => {
      const rules = await loadRewrites()
      expect(rules.filter((r) => r.source === '/' && !r.has?.some((m) => m.key === 'author'))).toEqual([])
    })
  })
})

describe('next.config.ts redirects() for /@name', () => {
  // A person following a profile link lands on the site; WordPress did the same (301 to `/`).
  // The rule excludes ActivityPub requests, which fall through to the rewrite above.
  const profileRedirect = async () => {
    const rules = (await nextConfig.redirects!()) as Redirect[]
    return rules.find((r) => r.source === '/@:name')
  }

  it('sends a browser to the home page', async () => {
    const rule = await profileRedirect()
    expect(rule?.destination).toBe('/')
    expect(rule?.permanent).toBe(false)
  })

  it('does not apply when the request asks for ActivityPub', async () => {
    const rule = await profileRedirect()
    const rewrite = (await loadRewrites()).find((r) => r.source === '/@:name')
    expect(acceptMatcher(rule!, 'missing')?.value).toBe(acceptMatcher(rewrite!, 'has')?.value)
  })

  it('stays on this app: it is not a backend-bound rule, so it has no host guard', async () => {
    const rule = await profileRedirect()
    expect(rule?.missing?.some((m) => m.type === 'host')).toBe(false)
  })
})
