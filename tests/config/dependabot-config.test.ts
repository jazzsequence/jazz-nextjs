import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * The cache handler is not pinned. It once was: an ignore of everything above 0.9.0, put in
 * after 0.11.0 took the live site down on 2026-09-04. cacheHandler.mjs has since bounded the
 * initialise that put GCS reads on the request path (the underlying cause was never fully
 * demonstrated), Live has run 0.11.0 since 2026-09-09, and the ignore went on suppressing every
 * newer release (and any security update in its range). If a future release really does need
 * holding back, say so here with the reason, rather than letting an ignore drift.
 */
const config = readFileSync(join(__dirname, '../../.github/dependabot.yml'), 'utf8')
const lines = config.split('\n').filter((line) => !line.trim().startsWith('#'))

describe('package.json', () => {
  it('declares the cache handler as a range, not an exact version', () => {
    const pkg = JSON.parse(readFileSync(join(__dirname, '../../package.json'), 'utf8'))
    const spec: string = pkg.dependencies['@pantheon-systems/nextjs-cache-handler']

    // An exact version string is a pin: it holds the handler back regardless of dependabot.yml.
    expect(spec).toMatch(/^[\^~]/)
  })
})

describe('.github/dependabot.yml', () => {
  it('does not ignore any version of the cache handler', () => {
    const entry = lines.findIndex((line) => line.includes('@pantheon-systems/nextjs-cache-handler'))

    expect(entry, 'an ignore entry names the cache handler').toBe(-1)
  })

  it('still ignores the other known-bad lines, so this is not a blanket removal', () => {
    const names = lines
      .map((line) => line.match(/dependency-name:\s*"([^"]+)"/)?.[1])
      .filter(Boolean)

    expect(names).toEqual(expect.arrayContaining(['next', 'typescript', 'eslint', 'vitest']))
  })
})
