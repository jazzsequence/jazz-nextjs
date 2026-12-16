import { describe, it, expect, vi, afterEach } from 'vitest'
import { execFileSync } from 'node:child_process'

const SHA = '0123456789abcdef0123456789abcdef01234567'

async function loadConfig() {
  vi.resetModules()
  return (await import('../../next.config')).default
}

describe('next.config.ts build identity', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('stamps the time of the build into the bundle', async () => {
    const before = Date.now()

    const config = await loadConfig()

    const stamped = Date.parse(config.env?.BUILD_TIMESTAMP ?? '')
    expect(Number.isNaN(stamped)).toBe(false)
    expect(stamped).toBeGreaterThanOrEqual(before)
    expect(stamped).toBeLessThanOrEqual(Date.now())
  })

  it("stamps this checkout's commit when nothing is injected", async () => {
    vi.stubEnv('BUILD_COMMIT_SHA', '')
    const head = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()

    const config = await loadConfig()

    expect(config.env?.BUILD_COMMIT_SHA).toBe(head)
  })

  it('stamps an injected commit, for a build that has no .git to ask', async () => {
    vi.stubEnv('BUILD_COMMIT_SHA', SHA)

    const config = await loadConfig()

    expect(config.env?.BUILD_COMMIT_SHA).toBe(SHA)
  })

  it('only ever stamps a string, because Next inlines env values as text', async () => {
    vi.stubEnv('BUILD_COMMIT_SHA', 'not-a-commit')

    const config = await loadConfig()

    expect(typeof config.env?.BUILD_COMMIT_SHA).toBe('string')
    expect(typeof config.env?.BUILD_TIMESTAMP).toBe('string')
  })
})
