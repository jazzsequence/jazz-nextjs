import { describe, it, expect, afterEach, vi } from 'vitest'

/**
 * One env var, WORDPRESS_BASE_URL, names the WordPress backend. Every endpoint path the app
 * calls is known to the code, so no env var should have to spell out `/wp-json/wp/v2` and
 * lock a URL pattern into configuration.
 *
 * The values are computed when the module is evaluated (build time), so each test stubs the
 * env and re-imports it.
 */

type Env = { base?: string; api?: string }

async function loadConfig(env: Env = {}) {
  // Empty string, not undefined: stubEnv('X', '') is falsy to `||` and cannot be overridden
  // by a developer's shell, so the "nothing set" case is deterministic.
  vi.stubEnv('WORDPRESS_BASE_URL', env.base ?? '')
  vi.stubEnv('WORDPRESS_API_URL', env.api ?? '')
  vi.resetModules()
  return import('@/lib/wordpress/config')
}

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('WORDPRESS_ORIGIN', () => {
  it('defaults to the backend host, https://app.jazzsequence.com, when nothing is set', async () => {
    const { WORDPRESS_ORIGIN } = await loadConfig()
    expect(WORDPRESS_ORIGIN).toBe('https://app.jazzsequence.com')
  })

  it('uses WORDPRESS_BASE_URL', async () => {
    const { WORDPRESS_ORIGIN } = await loadConfig({ base: 'https://app.jazzsequence.com' })
    expect(WORDPRESS_ORIGIN).toBe('https://app.jazzsequence.com')
  })

  describe('scheme', () => {
    it('assumes https when the value has no scheme', async () => {
      const { WORDPRESS_ORIGIN } = await loadConfig({ base: 'app.jazzsequence.com' })
      expect(WORDPRESS_ORIGIN).toBe('https://app.jazzsequence.com')
    })

    it('assumes https for a scheme-less host with a port', async () => {
      // `new URL('app.example.com:8080')` parses with protocol "app.example.com:" and an
      // origin of "null"; the scheme must be added before parsing, not after.
      const { WORDPRESS_ORIGIN } = await loadConfig({ base: 'app.example.com:8080' })
      expect(WORDPRESS_ORIGIN).toBe('https://app.example.com:8080')
    })

    it('respects an explicit http:// scheme (local development)', async () => {
      const { WORDPRESS_ORIGIN } = await loadConfig({ base: 'http://localhost:8080' })
      expect(WORDPRESS_ORIGIN).toBe('http://localhost:8080')
    })
  })

  describe('normalisation', () => {
    it('drops a trailing slash', async () => {
      const { WORDPRESS_ORIGIN } = await loadConfig({ base: 'https://app.jazzsequence.com/' })
      expect(WORDPRESS_ORIGIN).toBe('https://app.jazzsequence.com')
    })

    it('drops any path, query and fragment', async () => {
      const { WORDPRESS_ORIGIN } = await loadConfig({ base: 'https://app.jazzsequence.com/wp-json/?x=1#y' })
      expect(WORDPRESS_ORIGIN).toBe('https://app.jazzsequence.com')
    })

    it('trims surrounding whitespace', async () => {
      const { WORDPRESS_ORIGIN } = await loadConfig({ base: '  app.jazzsequence.com \n' })
      expect(WORDPRESS_ORIGIN).toBe('https://app.jazzsequence.com')
    })

    it('treats a whitespace-only value as unset', async () => {
      const { WORDPRESS_ORIGIN } = await loadConfig({ base: '   ' })
      expect(WORDPRESS_ORIGIN).toBe('https://app.jazzsequence.com')
    })
  })

  describe('retired WORDPRESS_API_URL', () => {
    it('is ignored, so a leftover value cannot redirect the backend', async () => {
      const { WORDPRESS_ORIGIN } = await loadConfig({ api: 'https://old.example.com/wp-json/wp/v2' })
      expect(WORDPRESS_ORIGIN).toBe('https://app.jazzsequence.com')
    })

    it('is ignored when WORDPRESS_BASE_URL is set too', async () => {
      const { WORDPRESS_ORIGIN } = await loadConfig({
        base: 'https://staging.example.com',
        api: 'https://old.example.com/wp-json/wp/v2',
      })
      expect(WORDPRESS_ORIGIN).toBe('https://staging.example.com')
    })

    it('does not validate it, so a malformed leftover cannot fail the build', async () => {
      const { WORDPRESS_ORIGIN } = await loadConfig({ api: 'ftp://example.com' })
      expect(WORDPRESS_ORIGIN).toBe('https://app.jazzsequence.com')
    })
  })

  describe('invalid values', () => {
    it.each(['https://', 'http://:80', 'ftp://example.com', 'not a url'])(
      'throws for %j, naming the variable, rather than silently falling back',
      async (bad) => {
        await expect(loadConfig({ base: bad })).rejects.toThrow(/WORDPRESS_BASE_URL/)
      },
    )
  })
})

describe('derived values', () => {
  it('exposes the backend hostname', async () => {
    const { WORDPRESS_HOSTNAME } = await loadConfig({ base: 'https://app.jazzsequence.com:8443' })
    expect(WORDPRESS_HOSTNAME).toBe('app.jazzsequence.com')
  })

  it('builds every known endpoint from the origin', async () => {
    const config = await loadConfig({ base: 'app.jazzsequence.com' })
    expect(config.WP_REST_URL).toBe('https://app.jazzsequence.com/wp-json/wp/v2')
    expect(config.WP_JSON_ROOT_URL).toBe('https://app.jazzsequence.com/wp-json')
    expect(config.GC_REST_URL).toBe('https://app.jazzsequence.com/wp-json/gc/v1')
    expect(config.ACCELERATE_REST_URL).toBe('https://app.jazzsequence.com/wp-json/accelerate/v1')
    expect(config.CONTACT_ENDPOINT).toBe('https://app.jazzsequence.com/wp-json/jazz-nextjs/v1/contact')
  })

  it('ignores GC_API_URL: the games endpoint follows the single base URL', async () => {
    vi.stubEnv('GC_API_URL', 'https://elsewhere.example.com/wp-json/gc/v1')
    const { GC_REST_URL } = await loadConfig({ base: 'https://app.jazzsequence.com' })
    expect(GC_REST_URL).toBe('https://app.jazzsequence.com/wp-json/gc/v1')
  })
})

describe('hostnames WordPress writes links with', () => {
  it('names the public site host', async () => {
    const { PUBLIC_SITE_HOSTNAME } = await loadConfig({ base: 'app.jazzsequence.com' })
    expect(PUBLIC_SITE_HOSTNAME).toBe('jazzsequence.com')
  })

  // What the site calls itself in canonical URLs, the sitemap, robots.txt, JSON-LD and og:image.
  // A fact about the site, not a deployment setting: it moved to an env var once, and the value
  // set on Pantheon (next.jazzsequence.com) then put the wrong host into every one of them.
  it('names the public site origin, and does not read it from the environment', async () => {
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://next.jazzsequence.com')
    const { PUBLIC_SITE_ORIGIN } = await loadConfig({ base: 'app.jazzsequence.com' })
    expect(PUBLIC_SITE_ORIGIN).toBe('https://jazzsequence.com')
  })

  it('lists the backend and the public site host', async () => {
    const { WORDPRESS_LINK_HOSTNAMES } = await loadConfig({ base: 'app.jazzsequence.com' })
    expect([...WORDPRESS_LINK_HOSTNAMES].sort()).toEqual(['app.jazzsequence.com', 'jazzsequence.com'])
  })

  it('lists a host once when the backend is the public site host', async () => {
    const { WORDPRESS_LINK_HOSTNAMES } = await loadConfig({ base: 'jazzsequence.com' })
    expect(WORDPRESS_LINK_HOSTNAMES).toEqual(['jazzsequence.com'])
  })
})
