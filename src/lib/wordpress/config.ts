/**
 * WordPress backend configuration — the single place that reads the backend env vars.
 *
 * One variable, WORDPRESS_BASE_URL, names the backend (e.g. `app.jazzsequence.com`). The
 * REST paths below are fixed in code: they are known, and spelling them out in an env var
 * would lock a particular URL pattern into configuration (and give a second place to get
 * wrong when the backend moves).
 *
 * Values are computed when this module is evaluated, i.e. at build time, so changing the
 * variable needs a rebuild. That is also true of `next.config.ts`, which imports this file —
 * so it uses a relative path and must not use the `@/` alias or import anything else.
 */

/**
 * The WordPress backend, which is not the public site. jazzsequence.com is served by this
 * Next.js app, so pointing the default at it would make the app request itself. The public
 * host is PUBLIC_SITE_HOSTNAME below.
 */
const DEFAULT_ORIGIN = 'https://app.jazzsequence.com'

const HAS_SCHEME = /^[a-z][a-z0-9+.-]*:\/\//i

/**
 * Reduce a user-supplied backend URL to its origin.
 *
 * The scheme is added *before* parsing: `new URL('app.example.com:8080')` does not throw, it
 * reads "app.example.com:" as the protocol and yields an origin of "null".
 */
function toOrigin(raw: string, source: string): string {
  const invalid = () =>
    new Error(
      `Invalid ${source}: expected a hostname or an http(s) URL such as "app.jazzsequence.com".`,
    )

  let url: URL
  try {
    url = new URL(HAS_SCHEME.test(raw) ? raw : `https://${raw}`)
  } catch {
    throw invalid()
  }
  if ((url.protocol !== 'http:' && url.protocol !== 'https:') || !url.hostname) {
    throw invalid()
  }
  return url.origin
}

/**
 * Resolve the backend origin: WORDPRESS_BASE_URL, else the default. The older
 * WORDPRESS_API_URL is not read: it was never set in a deployment, and honouring a stale copy
 * in someone's shell or `.env.local` would silently override the configured backend.
 *
 * A malformed value throws. Falling back to the default would send production traffic and
 * redirects to a different backend than the one that was configured, and nobody would notice.
 */
export function resolveWordPressOrigin(
  env: Record<string, string | undefined> = process.env,
): string {
  const base = env.WORDPRESS_BASE_URL?.trim()
  if (base) return toOrigin(base, 'WORDPRESS_BASE_URL')

  return DEFAULT_ORIGIN
}

export const WORDPRESS_ORIGIN = resolveWordPressOrigin()
export const WORDPRESS_HOSTNAME = new URL(WORDPRESS_ORIGIN).hostname

/**
 * The public site's own host. WordPress keeps writing links, menu items and stored image URLs
 * with it (WP_HOME) after the backend moves to another host, so a link on it still belongs to
 * this site. It is the public identity, not the backend, so it is not read from the env.
 */
export const PUBLIC_SITE_HOSTNAME = 'jazzsequence.com'

/**
 * What the site calls itself in canonical URLs, the sitemap, robots.txt, JSON-LD and og:image.
 * A fact about the site, deliberately not an env var: it was one (NEXT_PUBLIC_SITE_URL), and the
 * value set on Pantheon before the migration, next.jazzsequence.com, made every one of those
 * name a host that is not the public site. The sitemap is the one that breaks outright, because
 * a sitemap listing another host's URLs is rejected.
 */
export const PUBLIC_SITE_ORIGIN = `https://${PUBLIC_SITE_HOSTNAME}`

/** Every host WordPress may write an internal link with: the backend and the public site. */
export const WORDPRESS_LINK_HOSTNAMES: string[] = Array.from(
  new Set([WORDPRESS_HOSTNAME, PUBLIC_SITE_HOSTNAME]),
)

export const WP_JSON_ROOT_URL = `${WORDPRESS_ORIGIN}/wp-json`
export const WP_REST_URL = `${WP_JSON_ROOT_URL}/wp/v2`
export const GC_REST_URL = `${WP_JSON_ROOT_URL}/gc/v1`
export const ACCELERATE_REST_URL = `${WP_JSON_ROOT_URL}/accelerate/v1`
export const CONTACT_ENDPOINT = `${WP_JSON_ROOT_URL}/jazz-nextjs/v1/contact`
