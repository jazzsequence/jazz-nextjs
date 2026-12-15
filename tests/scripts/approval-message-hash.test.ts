import { describe, it, expect } from 'vitest'
import { writeFileSync, existsSync } from 'node:fs'
import path from 'node:path'
import { setupHookRepo, GOOD } from './helpers/hook-repo'

/**
 * The reviewer approval flag binds the commit MESSAGE as well as the staged content.
 *
 *   flag (v3):  <unix-timestamp> <index-fingerprint> <message-hash>
 *
 * Without the hash the reviewer reviews a diff and the agent then writes whatever message it
 * likes, so a reviewer could never judge or correct a message. This file covers the library:
 * hashing a message the way git records it, and accepting only v3 flags. message-binding.test.ts
 * covers how pre-commit and commit-msg use it. All of it runs the real scripts in a throwaway repo.
 */
const h = setupHookRepo()

describe('approval.sh message-hash', () => {
  it('prints a 40 character hex hash', () => {
    expect(h.messageHash(GOOD)).toMatch(/^[0-9a-f]{40}$/)
  })

  it.each([
    ['trailing whitespace on a line', GOOD.replace('Why it exists.', 'Why it exists.   ')],
    ['no final newline', GOOD.trimEnd()],
    ['extra blank lines at the end', `${GOOD}\n\n\n`],
    ['leading blank lines', `\n\n${GOOD}`],
    ['a run of blank lines between paragraphs', GOOD.replace('\n\nWhy', '\n\n\n\nWhy')],
  ])('ignores %s, which git normalises away', (_label, variant) => {
    expect(h.messageHash(variant)).toBe(h.messageHash(GOOD))
  })

  it.each([
    ['a changed subject', GOOD.replace('add a thing', 'add another thing')],
    ['a changed body', GOOD.replace('Why it exists.', 'Why it does not exist.')],
    ['a changed trailer', GOOD.replace('Sonnet 5.5', 'Opus 5.5')],
    // A `#` line is kept in the commit by `git commit -F`, so it has to be bound too.
    ['an added comment-style line', GOOD.replace('Why it exists.', '# Why it exists.')],
  ])('changes with %s', (_label, variant) => {
    expect(h.messageHash(variant)).not.toBe(h.messageHash(GOOD))
  })

  it('defaults to reviewer-commit-message in the repository root', () => {
    writeFileSync(path.join(h.repo, 'reviewer-commit-message'), GOOD)
    const result = h.cli(['message-hash'])
    expect(result.status, result.stderr).toBe(0)
    expect(result.stdout.trim()).toBe(h.messageHash(GOOD))
  })

  it('fails, printing nothing, when the file does not exist', () => {
    const result = h.cli(['message-hash', path.join(h.repo, 'nope')])
    expect(result.status).not.toBe(0)
    expect(result.stdout.trim()).toBe('')
  })
})

describe('the v3 approval flag', () => {
  it('is accepted when it carries a message hash, and is consumed', () => {
    h.writeFlag({})
    const result = h.cli(['check', h.flagPath(), '300'])
    expect(result.status, result.stdout).toBe(0)
    expect(existsSync(h.flagPath())).toBe(false)
  })

  it('is not consumed by peek, which the advisory layer uses', () => {
    h.writeFlag({})
    expect(h.cli(['peek', h.flagPath(), '300']).status).toBe(0)
    expect(existsSync(h.flagPath())).toBe(true)
  })

  it('rejects a v2 flag with no message hash, and says why', () => {
    h.writeFlag({ hash: null })
    const result = h.cli(['check', h.flagPath(), '300'])
    expect(result.status).not.toBe(0)
    expect(result.stdout).toMatch(/message/i)
    expect(existsSync(h.flagPath())).toBe(false)
  })

  it.each([
    ['too short', 'abc123'],
    ['not hex', 'z'.repeat(40)],
  ])('rejects a message hash that is %s', (_label, hash) => {
    h.writeFlag({ hash })
    expect(h.cli(['check', h.flagPath(), '300']).status).not.toBe(0)
    expect(existsSync(h.flagPath())).toBe(false)
  })

  it('reports version 3', () => {
    expect(h.cli(['version']).stdout.trim()).toBe('3')
  })
})

