import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { getBuildInfo } from '../../src/lib/build-info'

const SHA = '0123456789abcdef0123456789abcdef01234567'
const BUILT_AT = '2026-12-15T18:30:00.000Z'

describe('getBuildInfo', () => {
  beforeEach(() => {
    vi.stubEnv('BUILD_COMMIT_SHA', SHA)
    vi.stubEnv('BUILD_TIMESTAMP', BUILT_AT)
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  it('reports the commit and time that were stamped into the build', async () => {
    const info = await getBuildInfo()

    expect(info).toEqual({
      commitHash: SHA,
      commitShort: SHA.slice(0, 7),
      buildTime: BUILT_AT,
    })
  })

  it('does not make a network call', async () => {
    // A fresh module, so nothing cached by an earlier test can hide a request.
    vi.resetModules()
    const fresh = await import('../../src/lib/build-info')
    const fetchSpy = vi.spyOn(globalThis, 'fetch')

    await fresh.getBuildInfo()

    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('reports the build time, not the time of the request', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2027-06-01T00:00:00.000Z'))

    const info = await getBuildInfo()

    expect(info?.buildTime).toBe(BUILT_AT)
  })

  it('has no commit rather than a placeholder when the build could not find one', async () => {
    vi.stubEnv('BUILD_COMMIT_SHA', '')

    const info = await getBuildInfo()

    expect(info?.commitHash).toBeNull()
    expect(info?.commitShort).toBeNull()
    expect(info?.buildTime).toBe(BUILT_AT)
  })

  it('returns nothing when no build time was stamped in', async () => {
    vi.stubEnv('BUILD_TIMESTAMP', '')

    expect(await getBuildInfo()).toBeNull()
  })

  describe('when the build has no commit of its own (a Pantheon build)', () => {
    const DEPLOYED = 'fedcba9876543210fedcba9876543210fedcba98'

    beforeEach(() => {
      vi.stubEnv('BUILD_COMMIT_SHA', '')
      vi.stubEnv('PANTHEON_ENVIRONMENT', 'pr-202')
      vi.resetModules()
    })

    const respondWith = (body: unknown, status = 200) =>
      vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }),
      )

    it('asks GitHub which commit this environment is deployed at, by environment name', async () => {
      const fetchSpy = respondWith([{ sha: DEPLOYED }])
      const fresh = await import('../../src/lib/build-info')

      const info = await fresh.getBuildInfo()

      const url = new URL(String(fetchSpy.mock.calls[0][0]))
      expect(url.pathname).toBe('/repos/jazzsequence/jazz-nextjs/deployments')
      expect(url.searchParams.get('environment')).toBe('pr-202')
      expect(url.searchParams.get('per_page')).toBe('1')
      expect(info).toEqual({
        commitHash: DEPLOYED,
        commitShort: DEPLOYED.slice(0, 7),
        buildTime: BUILT_AT,
      })
    })

    it('does not look anything up when the build already has its commit', async () => {
      vi.stubEnv('BUILD_COMMIT_SHA', SHA)
      const fetchSpy = respondWith([{ sha: DEPLOYED }])
      const fresh = await import('../../src/lib/build-info')

      const info = await fresh.getBuildInfo()

      expect(fetchSpy).not.toHaveBeenCalled()
      expect(info?.commitHash).toBe(SHA)
    })

    it('does not look anything up outside a Pantheon environment', async () => {
      vi.stubEnv('PANTHEON_ENVIRONMENT', '')
      const fetchSpy = respondWith([{ sha: DEPLOYED }])
      const fresh = await import('../../src/lib/build-info')

      const info = await fresh.getBuildInfo()

      expect(fetchSpy).not.toHaveBeenCalled()
      expect(info?.commitHash).toBeNull()
    })

    it.each([
      ['GitHub answers with an error', () => respondWith({ message: 'rate limited' }, 403)],
      ['there is no deployment for the environment', () => respondWith([])],
      ['the answer is not a commit hash', () => respondWith([{ sha: 'unknown' }])],
      ['the request fails', () => vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline'))],
    ])('shows no commit, never a placeholder, when %s', async (_name, arrange) => {
      arrange()
      vi.spyOn(console, 'error').mockImplementation(() => {})
      const fresh = await import('../../src/lib/build-info')

      const info = await fresh.getBuildInfo()

      expect(info?.commitHash).toBeNull()
      expect(info?.commitShort).toBeNull()
      expect(info?.buildTime).toBe(BUILT_AT)
    })

    it('gives up on a GitHub that does not answer instead of holding the page', async () => {
      const fetchSpy = respondWith([{ sha: DEPLOYED }])
      const fresh = await import('../../src/lib/build-info')

      await fresh.getBuildInfo()

      const init = fetchSpy.mock.calls[0][1] as RequestInit
      expect(init.signal).toBeInstanceOf(AbortSignal)
    })

    it('lets the page cache the answer instead of asking on every request', async () => {
      const fetchSpy = respondWith([{ sha: DEPLOYED }])
      const fresh = await import('../../src/lib/build-info')

      await fresh.getBuildInfo()

      const init = fetchSpy.mock.calls[0][1] as RequestInit & { next?: { revalidate?: number } }
      expect(init.next?.revalidate).toBeGreaterThan(0)
    })
  })
})
