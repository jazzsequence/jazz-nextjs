import { describe, it, expect, vi } from 'vitest'
import { execFileSync } from 'node:child_process'
import { resolveBuildIdentity } from '../../src/lib/build-identity'

const SHA = '0123456789abcdef0123456789abcdef01234567'
const OTHER_SHA = 'fedcba9876543210fedcba9876543210fedcba98'
const NOW = new Date('2026-12-15T18:30:00.000Z')

describe('resolveBuildIdentity', () => {
  it('uses the injected commit and never asks git', () => {
    const git = vi.fn(() => OTHER_SHA)

    const { commit } = resolveBuildIdentity({ env: { BUILD_COMMIT_SHA: SHA }, git, now: () => NOW })

    expect(commit).toBe(SHA)
    expect(git).not.toHaveBeenCalled()
  })

  it('asks git when nothing is injected', () => {
    const { commit } = resolveBuildIdentity({ env: {}, git: () => `${SHA}\n`, now: () => NOW })

    expect(commit).toBe(SHA)
  })

  it('stamps the time it is called with, as an ISO string', () => {
    const { time } = resolveBuildIdentity({ env: {}, git: () => SHA, now: () => NOW })

    expect(time).toBe('2026-12-15T18:30:00.000Z')
  })

  it.each([
    ['a short hash', 'abc1234'],
    ['the word unknown', 'unknown'],
    ['uppercase hex', SHA.toUpperCase()],
    ['a value that would break out of an href', `${SHA.slice(0, 30)}"><script>`],
    ['a ref name', 'refs/heads/main'],
  ])('ignores an injected value that is %s and falls back to git', (_label, bad) => {
    const { commit } = resolveBuildIdentity({
      env: { BUILD_COMMIT_SHA: bad },
      git: () => OTHER_SHA,
      now: () => NOW,
    })

    expect(commit).toBe(OTHER_SHA)
  })

  it('returns an empty commit, not a guess, when git throws', () => {
    const { commit } = resolveBuildIdentity({
      env: {},
      git: () => {
        throw new Error('git: command not found')
      },
      now: () => NOW,
    })

    expect(commit).toBe('')
  })

  it('returns an empty commit when git prints something that is not a commit hash', () => {
    const { commit } = resolveBuildIdentity({
      env: {},
      git: () => 'fatal: not a git repository',
      now: () => NOW,
    })

    expect(commit).toBe('')
  })

  it('reads this checkout\'s real HEAD with nothing injected', () => {
    const head = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()

    const { commit } = resolveBuildIdentity({ env: {} })

    expect(commit).toBe(head)
  })
})
