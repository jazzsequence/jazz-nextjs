import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, copyFileSync, rmSync, chmodSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

/**
 * .githooks/commit-msg mechanically enforces what the reviewer checklist used to ask a reviewer
 * to eyeball: subject length (item 15), the Claude co-author trailer (item 17) and a
 * Conventional Commits subject (the format half of item 18). It runs after the message exists
 * and cannot be skipped by reviewer discretion.
 *
 * Run against real git in a throwaway repo, so the merge and revert exemptions are checked
 * against what git actually does rather than what we assume it does.
 */
const HOOK = path.resolve(__dirname, '../../.githooks/commit-msg')
const LIB = path.resolve(__dirname, '../../.githooks/lib/approval.sh')
const TRAILER = 'Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>'

let repo: string

// A throwaway repo must not inherit the developer's global config: signing keys, hooksPath and
// the rest would make these commits depend on whose machine runs the tests.
const gitEnv = () => {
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

const git = (args: string[], env: NodeJS.ProcessEnv = gitEnv()) =>
  spawnSync('git', args, { cwd: repo, env, encoding: 'utf8' })

const message = (subject: string, { body = '', trailer = TRAILER as string | null } = {}) =>
  [subject, body && `\n${body}`, trailer && `\n${trailer}`].filter(Boolean).join('\n') + '\n'

/**
 * Run the hook directly on a message file, as git does.
 *
 * The hook also refuses any message other than the one the reviewer approved, which
 * message-binding.test.ts covers. These tests are about the form of the message, so by default
 * they record the approval pre-commit would have left for exactly this message.
 */
function runHook(text: string, env: NodeJS.ProcessEnv = gitEnv()) {
  const file = path.join(repo, 'MSG')
  writeFileSync(file, text)
  const lib = (...args: string[]) =>
    spawnSync('bash', [path.join(repo, '.githooks/lib/approval.sh'), ...args], {
      cwd: repo,
      env: gitEnv(),
      encoding: 'utf8',
    }).stdout.trim()
  writeFileSync(
    path.join(repo, '.git/reviewer-approved-message'),
    [Math.floor(Date.now() / 1000), lib('fingerprint'), lib('message-hash', file)].join(' '),
  )
  return spawnSync('bash', [HOOK, file], { cwd: repo, env, encoding: 'utf8' })
}

beforeEach(() => {
  repo = mkdtempSync(path.join(tmpdir(), 'commit-msg-hook-'))
  git(['init', '-q', '-b', 'main'])
  mkdirSync(path.join(repo, '.githooks/lib'), { recursive: true })
  copyFileSync(LIB, path.join(repo, '.githooks/lib/approval.sh'))
})

afterEach(() => {
  rmSync(repo, { recursive: true, force: true })
})

describe('a conforming message', () => {
  it('is accepted', () => {
    expect(runHook(message('feat: add a thing')).status).toBe(0)
  })

  it.each([
    'feat: a',
    'fix(scope): a',
    'docs(reviewer): a',
    'chore(deps): a',
    'refactor!: a',
    'feat(api)!: a',
    'test: a',
    'ci: a',
    'perf: a',
    'build: a',
    'style: a',
  ])('accepts the Conventional Commits subject %s', (subject) => {
    expect(runHook(message(subject)).status).toBe(0)
  })

  it('accepts a body between the subject and the trailer', () => {
    expect(runHook(message('feat: a', { body: 'Why this exists.\n\nMore of it.' })).status).toBe(0)
  })
})

describe('the subject (checklist item 15)', () => {
  const subjectOfLength = (n: number) => `feat: ${'x'.repeat(n - 6)}`

  it('accepts exactly 72 characters', () => {
    expect(runHook(message(subjectOfLength(72))).status).toBe(0)
  })

  it('rejects 73 characters, and says the limit', () => {
    const result = runHook(message(subjectOfLength(73)))
    expect(result.status).not.toBe(0)
    expect(result.stderr).toMatch(/72/)
  })

  it('counts characters, not bytes', () => {
    // 72 characters but more than 72 bytes: an em dash is three bytes in UTF-8.
    const subject = `feat: ${'—'.repeat(66)}`
    expect([...subject]).toHaveLength(72)
    expect(runHook(message(subject)).status).toBe(0)
  })

  it('rejects an empty subject', () => {
    expect(runHook(message('')).status).not.toBe(0)
  })

  it('ignores comment lines git puts in the message file', () => {
    const text = `# Please enter the commit message\n${message('feat: a')}# On branch main\n`
    expect(runHook(text).status).toBe(0)
  })
})

describe('the Conventional Commits subject (the format half of item 18)', () => {
  it.each([
    ['no type', 'update the readme'],
    ['an unknown type', 'wip: stuff'],
    ['an uppercase type', 'Feat: a thing'],
    ['no space after the colon', 'feat:a thing'],
    ['an empty description', 'feat: '],
    ['an empty scope', 'feat(): a thing'],
    ['no colon', 'feat add a thing'],
  ])('rejects %s', (_label, subject) => {
    const result = runHook(message(subject))
    expect(result.status).not.toBe(0)
    expect(result.stderr).toMatch(/Conventional Commits/)
  })
})

describe('the co-author trailer (checklist item 17)', () => {
  it.each([
    ['a model name', 'Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>'],
    ['another model name', 'Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>'],
    ['no model name', 'Co-Authored-By: Claude <noreply@anthropic.com>'],
  ])('accepts %s', (_label, trailer) => {
    expect(runHook(message('feat: a', { trailer })).status).toBe(0)
  })

  it('rejects a missing trailer, and names what is required', () => {
    const result = runHook(message('feat: a', { trailer: null }))
    expect(result.status).not.toBe(0)
    expect(result.stderr).toMatch(/Co-Authored-By: Claude/)
  })

  it.each([
    ['a different co-author', 'Co-Authored-By: Someone <noreply@anthropic.com>'],
    ['a different address', 'Co-Authored-By: Claude <claude@example.com>'],
    ['a lookalike domain', 'Co-Authored-By: Claude <noreply@anthropic.com.evil.example>'],
    ['a name that only starts with Claude', 'Co-Authored-By: Claudette <noreply@anthropic.com>'],
    ['a missing address', 'Co-Authored-By: Claude'],
    ['trailing text', 'Co-Authored-By: Claude <noreply@anthropic.com> extra'],
  ])('rejects %s', (_label, trailer) => {
    expect(runHook(message('feat: a', { trailer })).status).not.toBe(0)
  })

  it('does not count a trailer that is only in a comment line', () => {
    const text = `feat: a\n\n# ${TRAILER}\n`
    expect(runHook(text).status).not.toBe(0)
  })
})

describe('the human', () => {
  it('is not gated under USER_COMMIT=1, since a human commit carries no Claude trailer', () => {
    const env = { ...gitEnv(), USER_COMMIT: '1' }
    expect(runHook(message('update the readme', { trailer: null }), env).status).toBe(0)
  })
})

// Merges are exempt by MERGE_HEAD, the way the size cap exempts them. Reverts need no rule: git
// never runs commit-msg for `git revert` (measured, with and without an editor). Exempting by a
// `Revert "…"` subject would only give anyone a bypass by naming a commit that way, so there is
// no subject exemption, and a hand-typed one is still checked.
describe('merge and revert commits', () => {
  // Installed as a real hook so git runs it, with the environment git gives it.
  const installHook = () => {
    mkdirSync(path.join(repo, '.git/hooks'), { recursive: true })
    const dest = path.join(repo, '.git/hooks/commit-msg')
    copyFileSync(HOOK, dest)
    chmodSync(dest, 0o755)
  }
  const commitFile = (name: string, subject: string) => {
    writeFileSync(path.join(repo, name), name)
    git(['add', name])
    // The hook is not installed yet when seeding history.
    return git(['commit', '-q', '-m', `${subject}\n\n${TRAILER}`])
  }

  it('lets git create a merge commit with git\'s own message', () => {
    commitFile('base', 'feat: base')
    git(['checkout', '-q', '-b', 'topic'])
    commitFile('topic-file', 'feat: topic')
    git(['checkout', '-q', 'main'])
    commitFile('main-file', 'feat: main')
    installHook()

    const merge = git(['merge', '--no-ff', '-m', "Merge branch 'topic'", 'topic'])

    expect(merge.status, merge.stderr).toBe(0)
    expect(git(['log', '-1', '--format=%s']).stdout.trim()).toBe("Merge branch 'topic'")
  })

  it('lets `git revert` create its commit with git\'s own message', () => {
    commitFile('base', 'feat: base')
    commitFile('second', 'feat: second')
    installHook()

    const revert = git(['revert', '--no-edit', 'HEAD'])

    expect(revert.status, revert.stderr).toBe(0)
    expect(git(['log', '-1', '--format=%s']).stdout.trim()).toMatch(/^Revert "/)
  })

  it('does not exempt a hand-typed commit just because its subject starts with Revert', () => {
    commitFile('base', 'feat: base')
    installHook()
    writeFileSync(path.join(repo, 'another'), 'x')
    git(['add', 'another'])

    const commit = git(['commit', '-q', '-m', 'Revert "feat: base"'])

    expect(commit.status).not.toBe(0)
  })

  it('still rejects an ordinary commit through git, so the exemption is not a hole', () => {
    commitFile('base', 'feat: base')
    installHook()
    writeFileSync(path.join(repo, 'another'), 'x')
    git(['add', 'another'])

    const commit = git(['commit', '-q', '-m', 'update the readme'])

    expect(commit.status).not.toBe(0)
  })

  it('does not exempt an ordinary commit just because its subject starts with Merge', () => {
    commitFile('base', 'feat: base')
    installHook()
    writeFileSync(path.join(repo, 'another'), 'x')
    git(['add', 'another'])

    const commit = git(['commit', '-q', '-m', 'Merge everything into one commit'])

    expect(commit.status).not.toBe(0)
  })
})
