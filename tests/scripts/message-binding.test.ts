import { describe, it, expect, beforeEach } from 'vitest'
import { spawnSync } from 'node:child_process'
import { writeFileSync, readFileSync, existsSync, copyFileSync, rmSync, chmodSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import {
  setupHookRepo,
  gitEnv,
  now,
  PRE_COMMIT,
  COMMIT_MSG,
  TRAILER,
  GOOD,
} from './helpers/hook-repo'

/**
 * How pre-commit and commit-msg use the message-bound approval flag (see
 * approval-message-hash.test.ts for the flag itself):
 *
 *   pre-commit  validates and consumes the flag, runs the suite, then records the approved
 *               message hash where commit-msg can find it. It cannot see the message itself.
 *   commit-msg  refuses any message other than the one the reviewer approved.
 *
 * Real scripts and real git, in a throwaway repo.
 */
const h = setupHookRepo()

const runPreCommit = (env: NodeJS.ProcessEnv = gitEnv()) =>
  spawnSync('bash', [PRE_COMMIT], { cwd: h.repo, env, encoding: 'utf8' })

function runCommitMsg(text: string, env: NodeJS.ProcessEnv = gitEnv()) {
  const file = path.join(h.repo, 'MSG')
  writeFileSync(file, text)
  return spawnSync('bash', [COMMIT_MSG, file], { cwd: h.repo, env, encoding: 'utf8' })
}

describe('pre-commit', () => {
  it('records the approved message hash for commit-msg once every check has passed', () => {
    const hash = h.messageHash(GOOD)
    h.writeFlag({ hash })

    const result = runPreCommit()

    expect(result.status, result.stdout + result.stderr).toBe(0)
    const [time, fp, recorded] = readFileSync(h.bindingPath(), 'utf8').trim().split(' ')
    expect(Math.abs(Number(time) - now())).toBeLessThan(30)
    expect(fp).toBe(h.fingerprint())
    expect(recorded).toBe(hash)
  })

  it('records nothing when the approval is rejected', () => {
    h.writeFlag({ hash: null })
    expect(runPreCommit().status).not.toBe(0)
    expect(existsSync(h.bindingPath())).toBe(false)
  })

  it('records nothing when there is no approval at all', () => {
    expect(runPreCommit().status).not.toBe(0)
    expect(existsSync(h.bindingPath())).toBe(false)
  })

  it('discards a binding left over from an earlier attempt', () => {
    h.writeBinding()
    expect(runPreCommit().status).not.toBe(0)
    expect(existsSync(h.bindingPath())).toBe(false)
  })

  it('records nothing for the human under USER_COMMIT=1, and discards a stale binding', () => {
    h.writeBinding()
    const result = runPreCommit({ ...gitEnv(), USER_COMMIT: '1' })
    expect(result.status, result.stdout + result.stderr).toBe(0)
    expect(existsSync(h.bindingPath())).toBe(false)
  })
})

describe('commit-msg and the approved message', () => {
  it('accepts the message the reviewer approved', () => {
    h.writeBinding()
    const result = runCommitMsg(GOOD)
    expect(result.status, result.stderr).toBe(0)
  })

  it('accepts the same message differing only in whitespace git normalises', () => {
    h.writeBinding()
    expect(runCommitMsg(`${GOOD.replace('Why it exists.', 'Why it exists.   ')}\n\n`).status).toBe(0)
  })

  it('rejects a message other than the approved one, even a conforming one', () => {
    h.writeBinding()
    const other = GOOD.replace('add a thing', 'add something else')
    const result = runCommitMsg(other)
    expect(result.status).not.toBe(0)
    expect(result.stderr).toMatch(/approved/i)
    expect(result.stderr).toMatch(/reviewer/i)
  })

  it('rejects when pre-commit recorded no approval', () => {
    const result = runCommitMsg(GOOD)
    expect(result.status).not.toBe(0)
    expect(result.stderr).toMatch(/approved/i)
  })

  it('rejects a binding that has outlived the approval timeout', () => {
    h.writeBinding({ time: now() - 301 })
    expect(runCommitMsg(GOOD).status).not.toBe(0)
  })

  it('honours REVIEWER_APPROVAL_TIMEOUT from .reviewer-config.sh', () => {
    writeFileSync(path.join(h.repo, '.reviewer-config.sh'), 'REVIEWER_APPROVAL_TIMEOUT=10\n')
    h.writeBinding({ time: now() - 30 })
    expect(runCommitMsg(GOOD).status).not.toBe(0)
  })

  it('rejects a binding recorded for different staged content', () => {
    h.writeBinding({ fp: '0'.repeat(40) })
    expect(runCommitMsg(GOOD).status).not.toBe(0)
  })

  it('rejects a binding that is malformed', () => {
    writeFileSync(h.bindingPath(), 'not a binding')
    expect(runCommitMsg(GOOD).status).not.toBe(0)
  })

  it('spends the binding, so one approval covers one commit attempt', () => {
    h.writeBinding()
    expect(runCommitMsg(GOOD).status).toBe(0)
    expect(existsSync(h.bindingPath())).toBe(false)
    expect(runCommitMsg(GOOD).status).not.toBe(0)
  })

  it('spends the binding even when it rejects the message', () => {
    h.writeBinding()
    expect(runCommitMsg(GOOD.replace('add a thing', 'add another thing')).status).not.toBe(0)
    expect(existsSync(h.bindingPath())).toBe(false)
  })

  it('reports a form problem and a binding problem together', () => {
    h.writeBinding()
    const result = runCommitMsg(`update the readme\n\n${TRAILER}\n`)
    expect(result.status).not.toBe(0)
    expect(result.stderr).toMatch(/Conventional Commits/)
    expect(result.stderr).toMatch(/approved/i)
  })

  it('does not need a binding for the human under USER_COMMIT=1', () => {
    const env = { ...gitEnv(), USER_COMMIT: '1' }
    expect(runCommitMsg('update the readme\n', env).status).toBe(0)
  })

  it('refuses to run when the shared approval library is missing, rather than skipping the check', () => {
    h.writeBinding()
    rmSync(h.repoLib())
    const result = runCommitMsg(GOOD)
    expect(result.status).not.toBe(0)
    expect(result.stderr).toMatch(/approval\.sh is missing/)
  })
})

describe('the whole path, through real git', () => {
  const install = () => {
    mkdirSync(path.join(h.repo, '.git/hooks'), { recursive: true })
    for (const [src, name] of [
      [PRE_COMMIT, 'pre-commit'],
      [COMMIT_MSG, 'commit-msg'],
    ] as const) {
      const dest = path.join(h.repo, '.git/hooks', name)
      copyFileSync(src, dest)
      chmodSync(dest, 0o755)
    }
  }
  const commits = () => Number(h.git(['rev-list', '--count', 'HEAD']).stdout.trim() || 0)

  beforeEach(install)

  it('commits the exact message the reviewer approved', () => {
    writeFileSync(path.join(h.repo, 'reviewer-commit-message'), GOOD)
    h.writeFlag({ hash: h.cli(['message-hash']).stdout.trim() })

    const commit = h.git(['commit', '-q', '-F', 'reviewer-commit-message'])

    expect(commit.status, commit.stdout + commit.stderr).toBe(0)
    expect(h.git(['log', '-1', '--format=%s']).stdout.trim()).toBe('feat: add a thing')
    expect(existsSync(h.bindingPath())).toBe(false)
  })

  it('commits a message the reviewer corrected, because the flag follows the file', () => {
    const corrected = GOOD.replace('add a thing', 'add the thing the reviewer asked for')
    writeFileSync(path.join(h.repo, 'reviewer-commit-message'), corrected)
    h.writeFlag({ hash: h.cli(['message-hash']).stdout.trim() })

    const commit = h.git(['commit', '-q', '-F', 'reviewer-commit-message'])

    expect(commit.status, commit.stdout + commit.stderr).toBe(0)
    expect(h.git(['log', '-1', '--format=%s']).stdout.trim()).toBe(
      'feat: add the thing the reviewer asked for',
    )
  })

  it('blocks a different message from the one that was reviewed, and writes no commit', () => {
    h.writeFlag({ hash: h.messageHash(GOOD) })

    const commit = h.git(['commit', '-q', '-m', 'feat: something the reviewer never saw', '-m', TRAILER])

    expect(commit.status).not.toBe(0)
    expect(commits()).toBe(0)
  })

  it('does not let one approval be reused for a second commit', () => {
    writeFileSync(path.join(h.repo, 'reviewer-commit-message'), GOOD)
    h.writeFlag({ hash: h.cli(['message-hash']).stdout.trim() })
    expect(h.git(['commit', '-q', '-F', 'reviewer-commit-message']).status).toBe(0)

    h.stage('b.md')
    expect(h.git(['commit', '-q', '-F', 'reviewer-commit-message']).status).not.toBe(0)
    expect(commits()).toBe(1)
  })
})
