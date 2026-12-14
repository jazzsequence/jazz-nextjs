import { describe, it, expect, afterEach, vi } from 'vitest'

/**
 * next/image only optimises images from hosts listed in `images.remotePatterns`. The WordPress
 * media library lives on the backend, so when WORDPRESS_BASE_URL moves to app.jazzsequence.com
 * the backend host must be allowed too — otherwise every featured image and in-content image
 * from the new backend is rejected by the optimiser.
 *
 * The backend host is read when next.config.ts is evaluated, so each test stubs the env and
 * re-imports the module.
 */

type RemotePattern = {
  protocol?: string
  hostname: string
  port?: string
  pathname?: string
}

async function loadPatterns(base: string): Promise<RemotePattern[]> {
  // Empty string, not undefined: it is falsy to `||` and cannot be overridden by a developer's
  // shell, so the "no env var set" case is deterministic.
  vi.stubEnv('WORDPRESS_BASE_URL', base)
  vi.stubEnv('WORDPRESS_API_URL', '')
  vi.resetModules()
  const { default: nextConfig } = await import('../../next.config')
  return (nextConfig.images?.remotePatterns ?? []) as RemotePattern[]
}

const forHost = (patterns: RemotePattern[], hostname: string) =>
  patterns.filter((p) => p.hostname === hostname)

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('next.config.ts images.remotePatterns', () => {
  it('allows uploads from the configured backend host (bare hostname, https assumed)', async () => {
    const patterns = await loadPatterns('app.jazzsequence.com')
    expect(forHost(patterns, 'app.jazzsequence.com')).toEqual([
      { protocol: 'https', hostname: 'app.jazzsequence.com', pathname: '/wp-content/uploads/**' },
    ])
  })

  it('follows an explicit http origin, including its port', async () => {
    const patterns = await loadPatterns('http://localhost:8080')
    expect(forHost(patterns, 'localhost')).toEqual([
      {
        protocol: 'http',
        hostname: 'localhost',
        port: '8080',
        pathname: '/wp-content/uploads/**',
      },
    ])
  })

  it('allows whatever host is configured rather than a hardcoded one', async () => {
    const patterns = await loadPatterns('backend.example.org')
    expect(forHost(patterns, 'backend.example.org')).toHaveLength(1)
  })

  it('keeps the CDN the media library offloads to', async () => {
    const patterns = await loadPatterns('app.jazzsequence.com')
    expect(forHost(patterns, 'sfo2.digitaloceanspaces.com')).toEqual([
      {
        protocol: 'https',
        hostname: 'sfo2.digitaloceanspaces.com',
        pathname: '/cdn.jazzsequence/**',
      },
    ])
  })

  it('keeps the public site host, which existing post content still points image URLs at', async () => {
    const patterns = await loadPatterns('app.jazzsequence.com')
    expect(forHost(patterns, 'jazzsequence.com')).toEqual([
      { protocol: 'https', hostname: 'jazzsequence.com', pathname: '/wp-content/uploads/**' },
    ])
  })

  it('lists a host once when the backend is the public host', async () => {
    const patterns = await loadPatterns('jazzsequence.com')
    expect(forHost(patterns, 'jazzsequence.com')).toHaveLength(1)
  })

  it('rejects an unparseable backend value instead of silently allowing the default', async () => {
    await expect(loadPatterns('not a url')).rejects.toThrow(/WORDPRESS_BASE_URL/)
  })
})
