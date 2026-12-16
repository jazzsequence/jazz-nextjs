import { execFileSync } from 'node:child_process'

/**
 * Which commit a build is, and when it was made. Evaluated once, while `next.config.ts` loads
 * during `next build`, and stamped into the bundle through the config's `env`. It never runs
 * on a request, so the footer cannot report a restart as a build or depend on an outside API.
 *
 * Config-time only: it uses `node:child_process`, so nothing in `app/` or `src/components/`
 * may import it.
 */

const COMMIT_SHA = /^[0-9a-f]{40}$/

export interface BuildIdentity {
  /** Full 40-character commit hash, or '' when the build could not find one. */
  commit: string
  /** ISO timestamp of when the build was configured. */
  time: string
}

interface ResolveOptions {
  env?: Record<string, string | undefined>
  git?: () => string
  now?: () => Date
}

function readGitHead(): string {
  return execFileSync('git', ['rev-parse', 'HEAD'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
    timeout: 5000,
  })
}

/**
 * A value is accepted only if it is a full lowercase commit hash: it ends up inside an href, so
 * anything else, including an injected `unknown`, is ignored instead of passed through. The
 * environment wins so a build that has no `.git` can be told its commit; otherwise git answers.
 * An empty commit means "not known", and the footer then shows no link rather than a wrong one.
 */
export function resolveBuildIdentity({
  env = process.env,
  git = readGitHead,
  now = () => new Date(),
}: ResolveOptions = {}): BuildIdentity {
  const time = now().toISOString()

  const injected = env.BUILD_COMMIT_SHA?.trim() ?? ''
  if (COMMIT_SHA.test(injected)) return { commit: injected, time }

  try {
    const fromGit = git().trim()
    if (COMMIT_SHA.test(fromGit)) return { commit: fromGit, time }
  } catch {
    // No git, or not a checkout: fall through to "not known".
  }

  return { commit: '', time }
}
