import { describe, it, expect, afterEach, vi } from 'vitest'

/**
 * Existing post content and stored featured-image URLs point at the public site host
 * (https://jazzsequence.com/wp-content/uploads/...). Once that host serves this app instead of
 * WordPress, those URLs would 404 — so /wp-content is proxied to the WordPress backend named by
 * WORDPRESS_BASE_URL. The URL in the browser (and in the stored content) stays the same.
 *
 * The origin is read when next.config.ts is evaluated, so each test stubs the env and
 * re-imports the module.
 */

type Rewrite = {
  source: string
  destination: string
  missing?: Array<{ type: string; value?: string }>
}

async function loadRewrites(base: string): Promise<Rewrite[]> {
  // Empty string, not undefined: it is falsy to `||` and cannot be overridden by a developer's
  // shell, so the "no env var set" case is deterministic.
  vi.stubEnv('WORDPRESS_BASE_URL', base)
  vi.stubEnv('WORDPRESS_API_URL', '')
  vi.resetModules()
  const { default: nextConfig } = await import('../../next.config')
  return (await nextConfig.rewrites!()) as Rewrite[]
}

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('next.config.ts rewrites()', () => {
  it('proxies /wp-content to the backend (bare hostname, https assumed)', async () => {
    const rules = await loadRewrites('app.jazzsequence.com')
    expect(rules.find((r) => r.source === '/wp-content/:path*')?.destination).toBe(
      'https://app.jazzsequence.com/wp-content/:path*',
    )
  })

  it('follows an explicit http origin, including its port', async () => {
    const rules = await loadRewrites('http://localhost:8080')
    expect(rules.find((r) => r.source === '/wp-content/:path*')?.destination).toBe(
      'http://localhost:8080/wp-content/:path*',
    )
  })

  it('rewrites nothing except /wp-content', async () => {
    const rules = await loadRewrites('app.jazzsequence.com')
    expect(rules.map((r) => r.source)).toEqual(['/wp-content/:path*'])
  })

  it('skips the rule on the backend host itself, so it cannot proxy to itself', async () => {
    const rules = await loadRewrites('app.jazzsequence.com')
    expect(rules[0].missing).toEqual([{ type: 'host', value: 'app\\.jazzsequence\\.com' }])
  })

  it('rejects an unparseable backend value instead of proxying somewhere unintended', async () => {
    await expect(loadRewrites('not a url')).rejects.toThrow(/WORDPRESS_BASE_URL/)
  })
})
