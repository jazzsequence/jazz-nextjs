/**
 * What the footer reports about the running build.
 *
 * "Last Built" is stamped in while `next build` loads `next.config.ts` (see `build-identity.ts`)
 * and read here as an inlined constant, so it is the build and not the container's last restart.
 *
 * The commit comes from the same stamp when the build could see one (a local build, with git).
 * A Pantheon build did not find one: the footer on a Pantheon environment showed no commit when
 * it relied on the stamp alone (how that happens was not established). So there the commit is
 * asked of GitHub instead: Pantheon's GitHub integration records a deployment against the
 * repository for every environment, carrying the commit SHA and named after the environment
 * (`dev`, `live`, `pr-N`). That is the commit the environment was deployed at, which is not the
 * same question as "the newest commit on a branch" and is why this does not drift ahead of what
 * is running.
 */

export interface BuildInfo {
  /** Full commit hash, or null when it could not be determined. */
  commitHash: string | null
  commitShort: string | null
  /** ISO timestamp of the build. */
  buildTime: string
}

const REPOSITORY = 'jazzsequence/jazz-nextjs'
const COMMIT_SHA = /^[0-9a-f]{40}$/

// GitHub allows unauthenticated reads only 60 an hour per address. One answer per environment
// is shared through the Data Cache for this long, so the footer stays well inside that.
const LOOKUP_REVALIDATE_SECONDS = 300

// An unbounded call on the render path turns a slow dependency into unavailability (the cache
// handler outage worked that way). The footer can do without a commit, not without a page.
const LOOKUP_TIMEOUT_MS = 3000

/**
 * The commit GitHub has recorded as deployed to this Pantheon environment, or null. Every
 * failure is a null: the footer shows no commit, never a placeholder or a guess.
 */
async function lookupDeployedCommit(environment: string): Promise<string | null> {
  try {
    const url = new URL(`https://api.github.com/repos/${REPOSITORY}/deployments`)
    url.searchParams.set('environment', environment)
    url.searchParams.set('per_page', '1')

    const response = await fetch(url, {
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': 'jazz-nextjs-footer',
      },
      next: { revalidate: LOOKUP_REVALIDATE_SECONDS },
      signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS),
    })
    if (!response.ok) {
      console.error(`GitHub deployments lookup for ${environment} returned ${response.status}`)
      return null
    }

    const [latest] = (await response.json()) as Array<{ sha?: unknown }>
    return typeof latest?.sha === 'string' && COMMIT_SHA.test(latest.sha) ? latest.sha : null
  } catch (error) {
    console.error(`GitHub deployments lookup for ${environment} failed:`, error)
    return null
  }
}

// Async because the commit may need a lookup, and so the footer and the tests that mock this
// module keep the shape they had.
export async function getBuildInfo(): Promise<BuildInfo | null> {
  // Literal `process.env.X` reads: Next replaces the BUILD_* ones at build time from `env` in
  // next.config.ts.
  const buildTime = process.env.BUILD_TIMESTAMP
  if (!buildTime) return null // the config did not run (for example, a test): say nothing

  const environment = process.env.PANTHEON_ENVIRONMENT
  const commit =
    process.env.BUILD_COMMIT_SHA || (environment ? await lookupDeployedCommit(environment) : null)

  return {
    commitHash: commit || null,
    commitShort: commit ? commit.slice(0, 7) : null,
    buildTime,
  }
}
