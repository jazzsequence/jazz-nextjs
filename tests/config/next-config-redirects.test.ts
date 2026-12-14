import { describe, it, expect, afterEach, vi } from 'vitest'

/**
 * WordPress login/admin paths must never be served by this app — they belong to the
 * WordPress backend. next.config.ts redirects them there, deriving the backend origin from
 * WORDPRESS_BASE_URL / WORDPRESS_API_URL (the same single-source-of-truth the rest of the app
 * uses), so the migration to app.jazzsequence.com is an env-var change, not a code change.
 *
 * The origin is read when next.config.ts is evaluated, so each test stubs the env and
 * re-imports the module.
 */

type Redirect = {
  source: string
  destination: string
  permanent: boolean
  missing?: Array<{ type: string; value?: string }>
}

async function loadRedirects(env: { base?: string; api?: string } = {}): Promise<Redirect[]> {
  // Empty string, not undefined: stubEnv('X', '') is falsy to `||` and cannot be overridden by
  // a developer's shell, so the "no env var set" case is deterministic.
  vi.stubEnv('WORDPRESS_BASE_URL', env.base ?? '')
  vi.stubEnv('WORDPRESS_API_URL', env.api ?? '')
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

  describe('where they are redirected to', () => {
    it('defaults to the backend, app.jazzsequence.com, when no backend env var is set', async () => {
      const rules = await loadRedirects()
      expect(bySource(rules, '/wp-login.php')?.destination).toBe('https://app.jazzsequence.com/wp-login.php')
    })

    it('derives the origin from WORDPRESS_API_URL, ignoring its /wp-json/wp/v2 path', async () => {
      const rules = await loadRedirects({ api: 'https://app.jazzsequence.com/wp-json/wp/v2' })
      expect(bySource(rules, '/wp-login.php')?.destination).toBe('https://app.jazzsequence.com/wp-login.php')
    })

    it('prefers WORDPRESS_BASE_URL over WORDPRESS_API_URL', async () => {
      const rules = await loadRedirects({
        base: 'https://app.jazzsequence.com/',
        api: 'https://elsewhere.example/wp-json/wp/v2',
      })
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
      for (const rule of rules) {
        expect(rule.missing, rule.source).toEqual([
          { type: 'host', value: 'app\\.jazzsequence\\.com' },
        ])
      }
    })
  })
})
