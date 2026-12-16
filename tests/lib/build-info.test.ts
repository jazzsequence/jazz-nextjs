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
})
