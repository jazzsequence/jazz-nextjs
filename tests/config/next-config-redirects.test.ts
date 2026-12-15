import { describe, it, expect, afterEach, vi } from 'vitest'

/**
 * WordPress login/admin paths must never be served by this app — they belong to the
 * WordPress backend. next.config.ts redirects them there, deriving the backend origin from
 * WORDPRESS_BASE_URL (the same single-source-of-truth the rest of the app
 * uses), so the migration to app.jazzsequence.com is an env-var change, not a code change.
 *
 * The origin is read when next.config.ts is evaluated, so each test stubs the env and
 * re-imports the module.
 */

type Redirect = {
  source: string
  destination: string
  permanent: boolean
  has?: Array<{ type: string; key?: string; value?: string }>
  missing?: Array<{ type: string; value?: string }>
}

async function loadRedirects(env: { base?: string } = {}): Promise<Redirect[]> {
  // Empty string, not undefined: stubEnv('X', '') is falsy to `||` and cannot be overridden by
  // a developer's shell, so the "no env var set" case is deterministic.
  vi.stubEnv('WORDPRESS_BASE_URL', env.base ?? '')
  vi.resetModules()
  const { default: nextConfig } = await import('../../next.config')
  return (await nextConfig.redirects!()) as Redirect[]
}

const bySource = (rules: Redirect[], source: string) => rules.find((r) => r.source === source)

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('next.config.ts redirects()', () => {
  describe('which paths are redirected', () => {
    it('redirects every wp-admin path, preserving the sub-path', async () => {
      const rules = await loadRedirects({ base: 'https://app.jazzsequence.com' })
      expect(bySource(rules, '/wp-admin/:path*')?.destination).toBe(
        'https://app.jazzsequence.com/wp-admin/:path*',
      )
    })

    it.each(['wp-login.php', 'wp-signup.php', 'wp-activate.php', 'wp-register.php'])(
      'redirects /%s to the same file on the backend',
      async (file) => {
        const rules = await loadRedirects({ base: 'https://app.jazzsequence.com' })
        expect(bySource(rules, `/${file}`)?.destination).toBe(`https://app.jazzsequence.com/${file}`)
      },
    )

    it('maps the WordPress core login alias /login to wp-login.php', async () => {
      const rules = await loadRedirects({ base: 'https://app.jazzsequence.com' })
      expect(bySource(rules, '/login')?.destination).toBe('https://app.jazzsequence.com/wp-login.php')
    })

    it.each(['/admin', '/dashboard'])(
      'maps the WordPress core admin alias %s to wp-admin',
      async (alias) => {
        const rules = await loadRedirects({ base: 'https://app.jazzsequence.com' })
        expect(bySource(rules, alias)?.destination).toBe('https://app.jazzsequence.com/wp-admin/')
      },
    )
  })

  // WordPress served the RSS feeds at the public host; subscribers keep that URL. This app has no
  // feed of its own, so once the public host serves it the feeds are redirected to the backend,
  // which still generates them. Without this /feed answers 404 and every reader loses the site.
  describe('RSS feeds', () => {
    it.each([
      ['/feed', 'https://app.jazzsequence.com/feed/'],
      ['/feed/:type(rss|rss2|atom|rdf)', 'https://app.jazzsequence.com/feed/:type/'],
      // The comments feed and every archive feed (category, tag, series, author, a post's
      // comments) are all `<anything>/feed`.
      ['/:path+/feed', 'https://app.jazzsequence.com/:path+/feed/'],
      ['/:path+/feed/:type(rss|rss2|atom|rdf)', 'https://app.jazzsequence.com/:path+/feed/:type/'],
    ])('redirects %s to the backend feed', async (source, destination) => {
      const rules = await loadRedirects({ base: 'https://app.jazzsequence.com' })
      expect(bySource(rules, source)?.destination).toBe(destination)
    })

    it('redirects the old query-string form /?feed=rss2 to the same feed on the backend', async () => {
      const rules = await loadRedirects({ base: 'https://app.jazzsequence.com' })
      const rule = rules.find((r) => r.source === '/' && r.has?.some((h) => h.key === 'feed'))
      expect(rule?.has).toEqual([{ type: 'query', key: 'feed', value: '(?<feed>.+)' }])
      expect(rule?.destination).toBe('https://app.jazzsequence.com/?feed=:feed')
    })

    it('follows WORDPRESS_BASE_URL, so the feeds move with the backend', async () => {
      const rules = await loadRedirects({ base: 'https://wp.example.com' })
      expect(bySource(rules, '/feed')?.destination).toBe('https://wp.example.com/feed/')
    })
  })

  describe('where they are redirected to', () => {
    it('defaults to the backend, app.jazzsequence.com, when no backend env var is set', async () => {
      const rules = await loadRedirects()
      expect(bySource(rules, '/wp-login.php')?.destination).toBe('https://app.jazzsequence.com/wp-login.php')
    })

    it('assumes https when WORDPRESS_BASE_URL is a bare hostname', async () => {
      const rules = await loadRedirects({ base: 'app.jazzsequence.com' })
      expect(bySource(rules, '/wp-login.php')?.destination).toBe('https://app.jazzsequence.com/wp-login.php')
      // The loop guard must key on the same host the redirects point at.
      expect(bySource(rules, '/wp-login.php')?.missing).toEqual([
        { type: 'host', value: 'app\\.jazzsequence\\.com' },
      ])
    })

    it('fails the build for an unparseable env var instead of redirecting to a different backend', async () => {
      await expect(loadRedirects({ base: 'not a url' })).rejects.toThrow(/WORDPRESS_BASE_URL/)
    })
  })

  describe('how they are redirected', () => {
    it('uses temporary (307) redirects so a browser never caches a stale backend host', async () => {
      const rules = await loadRedirects()
      expect(rules.length).toBeGreaterThan(0)
      for (const rule of rules) expect(rule.permanent, rule.source).toBe(false)
    })

    it('skips the redirect on the backend host itself, so it cannot loop', async () => {
      // During cutover this app can answer on the same host WORDPRESS_BASE_URL names. Without the
      // guard /wp-admin would redirect to itself forever.
      const rules = await loadRedirects({ base: 'https://app.jazzsequence.com' })
      // Only rules that leave for the backend can loop; the ones that stay on this app (the
      // /@name redirect to the home page) have nothing to guard against.
      const toBackend = rules.filter((r) => r.destination.startsWith('https://app.jazzsequence.com'))
      expect(toBackend.length).toBeGreaterThan(0)
      for (const rule of toBackend) {
        expect(rule.missing, rule.source).toEqual([
          { type: 'host', value: 'app\\.jazzsequence\\.com' },
        ])
      }
    })
  })
})
