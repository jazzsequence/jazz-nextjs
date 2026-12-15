import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { spawnSync } from 'node:child_process'
import {
  mkdtempSync,
  mkdirSync,
  cpSync,
  rmSync,
  readFileSync,
  writeFileSync,
  existsSync,
  statSync,
  appendFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { createHash } from 'node:crypto'
import path from 'node:path'

/**
 * .githooks/install.sh copies each tracked hook into .git/hooks/ and records the hash it
 * installed in .reviewer-manifest. The installed copy is what git runs, so one that silently
 * drifts from its source is invisible until it misbehaves; the manifest is what lets a re-run
 * tell "unchanged since install" (safe to update) from "edited by hand" (preserve, warn).
 *
 * Every hook goes through the same path, so the commit-msg hook cannot go stale unnoticed the
 * way the pre-commit one was meant not to.
 */
const REPO_ROOT = path.resolve(__dirname, '../..')
const HOOKS = ['pre-commit', 'commit-msg']

let repo: string

const sha = (file: string) => createHash('sha256').update(readFileSync(file)).digest('hex')
const installed = (hook: string) => path.join(repo, '.git/hooks', hook)
const source = (hook: string) => path.join(repo, '.githooks', hook)
const manifest = () => readFileSync(path.join(repo, '.reviewer-manifest'), 'utf8')

function install(...args: string[]) {
  const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' }
  return spawnSync('bash', ['.githooks/install.sh', ...args], { cwd: repo, env, encoding: 'utf8' })
}

beforeEach(() => {
  repo = mkdtempSync(path.join(tmpdir(), 'install-hooks-'))
  spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: repo })
  cpSync(path.join(REPO_ROOT, '.githooks'), path.join(repo, '.githooks'), { recursive: true })
  cpSync(path.join(REPO_ROOT, '.reviewer-config.sh'), path.join(repo, '.reviewer-config.sh'))
})

afterEach(() => {
  rmSync(repo, { recursive: true, force: true })
})

describe('a fresh install', () => {
  it.each(HOOKS)('installs %s as an executable copy of its source', (hook) => {
    const result = install()

    expect(result.status, result.stderr + result.stdout).toBe(0)
    expect(existsSync(installed(hook))).toBe(true)
    expect(sha(installed(hook))).toBe(sha(source(hook)))
    expect(statSync(installed(hook)).mode & 0o111).not.toBe(0)
  })

  it.each(HOOKS)('records the hash it installed for %s in the manifest', (hook) => {
    install()

    expect(manifest()).toContain(`${sha(source(hook))}\t.git/hooks/${hook}`)
  })

  it('also records the approval library, which the pre-commit hook sources', () => {
    install()

    expect(manifest()).toContain(`${sha(path.join(repo, '.githooks/lib/approval.sh'))}\t.githooks/lib/approval.sh`)
  })
})

describe('re-running it', () => {
  it('reports each hook as current and changes nothing', () => {
    install()
    const before = HOOKS.map((h) => sha(installed(h)))

    const result = install()

    expect(result.status).toBe(0)
    expect(HOOKS.map((h) => sha(installed(h)))).toEqual(before)
    expect(result.stdout.match(/already current/g)).toHaveLength(HOOKS.length)
    expect(existsSync(`${installed('commit-msg')}.bak`)).toBe(false)
  })

  it('updates a hook whose source changed, when the installed copy is unchanged since install', () => {
    install()
    appendFileSync(source('commit-msg'), '\n# a later change to the tracked source\n')

    const result = install()

    expect(result.status, result.stderr + result.stdout).toBe(0)
    expect(sha(installed('commit-msg'))).toBe(sha(source('commit-msg')))
    expect(manifest()).toContain(`${sha(source('commit-msg'))}\t.git/hooks/commit-msg`)
  })
})

describe('a hook edited by hand', () => {
  const customise = () => {
    install()
    appendFileSync(installed('commit-msg'), '\n# a local customisation\n')
    return readFileSync(installed('commit-msg'), 'utf8')
  }

  it('is preserved, with a warning, and the exit is non-zero', () => {
    const edited = customise()
    appendFileSync(source('commit-msg'), '\n# an upstream change\n')

    const result = install()

    expect(result.status).not.toBe(0)
    expect(readFileSync(installed('commit-msg'), 'utf8')).toBe(edited)
    expect(result.stdout).toMatch(/differs from/)
  })

  it('is still recognised as customised on the next run, not mistaken for stale and overwritten', () => {
    const edited = customise()
    appendFileSync(source('commit-msg'), '\n# an upstream change\n')
    install()

    const second = install()

    expect(second.status).not.toBe(0)
    expect(readFileSync(installed('commit-msg'), 'utf8')).toBe(edited)
  })

  it('does not stop the other hooks being updated', () => {
    customise()
    appendFileSync(source('pre-commit'), '\n# an upstream change\n')

    install()

    expect(sha(installed('pre-commit'))).toBe(sha(source('pre-commit')))
  })

  it('is overwritten by --force, with the edited copy backed up', () => {
    const edited = customise()

    const result = install('--force')

    expect(result.status, result.stderr + result.stdout).toBe(0)
    expect(sha(installed('commit-msg'))).toBe(sha(source('commit-msg')))
    expect(readFileSync(`${installed('commit-msg')}.bak`, 'utf8')).toBe(edited)
  })
})

describe('a hook that predates manifest tracking', () => {
  it('is backed up before being replaced', () => {
    mkdirSync(path.join(repo, '.git/hooks'), { recursive: true })
    writeFileSync(installed('commit-msg'), '#!/bin/sh\n# written by hand\n')

    const result = install()

    expect(result.status, result.stderr + result.stdout).toBe(0)
    expect(readFileSync(`${installed('commit-msg')}.bak`, 'utf8')).toContain('written by hand')
    expect(sha(installed('commit-msg'))).toBe(sha(source('commit-msg')))
  })
})

describe('--check', () => {
  it('reports status for every hook and changes nothing', () => {
    const result = install('--check')

    expect(result.status).toBe(0)
    expect(result.stdout).toMatch(/pre-commit/)
    expect(result.stdout).toMatch(/commit-msg/)
    for (const hook of HOOKS) expect(existsSync(installed(hook))).toBe(false)
    expect(existsSync(path.join(repo, '.reviewer-manifest'))).toBe(false)
  })
})

describe('preflight', () => {
  it.each(HOOKS)('refuses to install anything when the %s source is missing', (hook) => {
    rmSync(source(hook))

    const result = install()

    expect(result.status).not.toBe(0)
    expect(result.stdout).toContain(`.githooks/${hook}`)
    for (const other of HOOKS) expect(existsSync(installed(other))).toBe(false)
  })

  it('refuses to install a hook with a syntax error', () => {
    appendFileSync(source('commit-msg'), '\nif then fi (\n')

    const result = install()

    expect(result.status).not.toBe(0)
    for (const hook of HOOKS) expect(existsSync(installed(hook))).toBe(false)
  })
})
