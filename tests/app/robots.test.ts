import { describe, it, expect, vi, afterEach } from 'vitest'
import robots from '@/app/robots'

describe('robots', () => {
  // In afterEach, not at the end of a test body: a failed assertion would skip the latter and
  // leave the stubbed variable in place for the rest of the file.
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('should return rules allowing all user agents', () => {
    const result = robots()
    expect(result.rules).toMatchObject({
      userAgent: '*',
      allow: '/',
    })
  })

  it('should disallow api and style-guide routes', () => {
    const result = robots()
    expect((result.rules as { disallow: string[] }).disallow).toContain('/api/')
    expect((result.rules as { disallow: string[] }).disallow).toContain('/style-guide')
  })

  it('should include sitemap URL with default base URL', () => {
    const result = robots()
    expect(result.sitemap).toBe('https://jazzsequence.com/sitemap.xml')
  })

  it('names the public site in the sitemap URL whatever NEXT_PUBLIC_SITE_URL says', async () => {
    // Pantheon has this set to the pre-migration host; robots.txt must not follow it.
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://next.jazzsequence.com')
    vi.resetModules()
    const { default: freshRobots } = await import('@/app/robots')
    expect(freshRobots().sitemap).toBe('https://jazzsequence.com/sitemap.xml')
  })
})
