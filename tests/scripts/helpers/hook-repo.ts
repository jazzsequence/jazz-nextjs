import { beforeEach, afterEach, expect } from 'vitest'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, copyFileSync, rmSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

/**
 * A throwaway git repo wired for the reviewer approval scripts, for the tests that run
 * .githooks/lib/approval.sh, pre-commit and commit-msg for real. Call setupHookRepo() at the top
 * of a test file: it registers its own beforeEach and afterEach.
 */
export const ROOT = path.resolve(__dirname, '../../..')
export const LIB = path.join(ROOT, '.githooks/lib/approval.sh')
export const PRE_COMMIT = path.join(ROOT, '.githooks/pre-commit')
export const COMMIT_MSG = path.join(ROOT, '.githooks/commit-msg')
export const TRAILER = 'Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>'
export const GOOD = `feat: add a thing\n\nWhy it exists.\n\n${TRAILER}\n`

// A throwaway repo must not inherit the developer's global git config (signing, hooksPath).
export const gitEnv = () => {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_SYSTEM: '/dev/null',
    GIT_AUTHOR_NAME: 'Test',
    GIT_AUTHOR_EMAIL: 'test@example.com',
    GIT_COMMITTER_NAME: 'Test',
    GIT_COMMITTER_EMAIL: 'test@example.com',
  }
  delete env.USER_COMMIT
  return env
}

export const now = () => Math.floor(Date.now() / 1000)

export function setupHookRepo() {
  let repo = ''

  const git = (args: string[], env: NodeJS.ProcessEnv = gitEnv()) =>
    spawnSync('git', args, { cwd: repo, env, encoding: 'utf8' })
  const repoLib = () => path.join(repo, '.githooks/lib/approval.sh')
  const cli = (args: string[]) =>
    spawnSync('bash', [repoLib(), ...args], { cwd: repo, env: gitEnv(), encoding: 'utf8' })
  const fingerprint = () => cli(['fingerprint']).stdout.trim()

  function messageHash(text: string): string {
    const file = path.join(repo, 'hash-input')
    writeFileSync(file, text)
    const result = cli(['message-hash', file])
    expect(result.status, result.stderr).toBe(0)
    return result.stdout.trim()
  }

  const stage = (name = 'a.md') => {
    writeFileSync(path.join(repo, name), `${name}\n`)
    git(['add', name])
  }

  beforeEach(() => {
    repo = mkdtempSync(path.join(tmpdir(), 'hook-repo-'))
    git(['init', '-q', '-b', 'main'])
    mkdirSync(path.join(repo, '.githooks/lib'), { recursive: true })
    copyFileSync(LIB, repoLib())
    stage()
  })

  afterEach(() => {
    rmSync(repo, { recursive: true, force: true })
  })

  return {
    get repo() {
      return repo
    },
    git,
    repoLib,
    cli,
    fingerprint,
    messageHash,
    stage,
    flagPath: () => path.join(repo, 'reviewer-approved'),
    bindingPath: () => path.join(repo, '.git/reviewer-approved-message'),
    /** What a reviewer writes as its last action. */
    writeFlag(parts: { time?: number; fp?: string; hash?: string | null }) {
      const fields = [String(parts.time ?? now()), parts.fp ?? fingerprint()]
      if (parts.hash !== null) fields.push(parts.hash ?? messageHash(GOOD))
      writeFileSync(path.join(repo, 'reviewer-approved'), fields.join(' '))
    },
    /** What pre-commit leaves behind for commit-msg. */
    writeBinding(parts: { time?: number; fp?: string; hash?: string } = {}) {
      writeFileSync(
        path.join(repo, '.git/reviewer-approved-message'),
        [parts.time ?? now(), parts.fp ?? fingerprint(), parts.hash ?? messageHash(GOOD)].join(' '),
      )
    },
  }
}
