/**
 * What the footer reports about the running build.
 *
 * Both values are stamped in while `next build` loads `next.config.ts` (see
 * `build-identity.ts`) and read here as inlined constants. Nothing is fetched or computed per
 * request, so "Last Built" is the build and not the container's last restart, and the commit
 * is the one this build was made from, not whatever `main` is at now.
 */

export interface BuildInfo {
  /** Full commit hash, or null when the build could not determine one. */
  commitHash: string | null
  commitShort: string | null
  /** ISO timestamp of the build. */
  buildTime: string
}

// Async only so the footer and the tests that mock this module keep the shape they had.
export async function getBuildInfo(): Promise<BuildInfo | null> {
  // Literal `process.env.X` reads: Next replaces these at build time from `env` in next.config.ts.
  const buildTime = process.env.BUILD_TIMESTAMP
  const commit = process.env.BUILD_COMMIT_SHA

  // No stamp means the config did not run (for example, a test): say nothing rather than guess.
  if (!buildTime) return null

  return {
    commitHash: commit || null,
    commitShort: commit ? commit.slice(0, 7) : null,
    buildTime,
  }
}
