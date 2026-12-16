import type { NextConfig } from "next";
// Relative path, not the `@/` alias: the alias is not resolved while the config is loaded.
import {
  WORDPRESS_ORIGIN as wpOrigin,
  PUBLIC_SITE_HOSTNAME as PUBLIC_SITE_HOST,
} from "./src/lib/wordpress/config";
import { resolveBuildIdentity } from "./src/lib/build-identity";

// WordPress uploads, as next/image sees them. The backend host comes from WORDPRESS_BASE_URL so
// moving the backend needs no code change; the public site host stays because existing post
// content and stored featured-image URLs still point at it. A host is listed once when the two
// are the same.
type RemotePattern = NonNullable<NonNullable<NextConfig["images"]>["remotePatterns"]>[number];
type RouteHas = NonNullable<
  Awaited<ReturnType<NonNullable<NextConfig["redirects"]>>>[number]["has"]
>[number];

const WP_UPLOADS_PATH = "/wp-content/uploads/**";

const backendUrl = new URL(wpOrigin);

// Rules that send a request to the backend are skipped when this app is itself answering on the
// backend host (cutover window, or WORDPRESS_BASE_URL pointing at the frontend): they would loop.
const notOnBackendHost = [
  { type: "host" as const, value: backendUrl.hostname.replace(/\./g, "\\.") },
];
const wpUploadPatterns: RemotePattern[] = [
  {
    protocol: backendUrl.protocol === "http:" ? "http" : "https",
    hostname: backendUrl.hostname,
    ...(backendUrl.port && { port: backendUrl.port }),
    pathname: WP_UPLOADS_PATH,
  },
  ...(backendUrl.hostname === PUBLIC_SITE_HOST && backendUrl.protocol === "https:" && !backendUrl.port
    ? []
    : [{ protocol: "https" as const, hostname: PUBLIC_SITE_HOST, pathname: WP_UPLOADS_PATH }]),
];

// What a fediverse server sends for an actor: `application/activity+json`, or `application/ld+json`
// with the ActivityStreams profile. A browser, a feed reader and curl send neither.
const ACTIVITYPUB_ACCEPT: RouteHas = {
  type: "header",
  key: "accept",
  value: ".*(activity\\+json|ld\\+json).*",
};

// WordPress login/admin entry points. They live on the backend, never in this app.
const WP_LOGIN_FILES = ["wp-login.php", "wp-signup.php", "wp-activate.php", "wp-register.php"];

// Which commit this build is, and when it was made, worked out once while the config loads.
const buildIdentity = resolveBuildIdentity();

const nextConfig: NextConfig = {
  reactStrictMode: true,
  output: "standalone", // Required for Pantheon deployment

  // Inlined into the bundle at build, so the footer never computes either on a request. An
  // empty commit means the build could not find one (git unavailable or not a checkout, and no
  // BUILD_COMMIT_SHA); on Pantheon `getBuildInfo()` then asks GitHub (see build-info.ts).
  env: {
    BUILD_COMMIT_SHA: buildIdentity.commit,
    BUILD_TIMESTAMP: buildIdentity.time,
  },

  // Pantheon persistent cache handler (production only, when on Pantheon)
  ...(process.env.NODE_ENV === "production" && process.env.PANTHEON_ENVIRONMENT && {
    cacheHandler: "./cacheHandler.mjs",
    cacheMaxMemorySize: 0, // Disable default in-memory caching
  }),

  // Tell Pantheon GCDN to cache HTML page responses for one year.
  //
  // Surrogate-Control is read by the GCDN for its own TTL decisions and stripped
  // before forwarding to the browser. This works even when Next.js emits
  // Cache-Control: private for dynamically-rendered segments — the GCDN respects
  // Surrogate-Control over Cache-Control for shared-cache caching decisions.
  //
  // TTL is one year (31536000s) — on-demand invalidation via /api/revalidate
  // webhooks handles content freshness; TTL is just the safety-net expiry.
  // High TTL is safe because @pantheon-systems/nextjs-cache-handler's GcsCacheHandler
  // maintains a tag-to-key mapping in GCS and calls the Pantheon outbound proxy
  // directly on revalidateTag() / revalidatePath() to clear matching GCDN entries.
  //
  // Excludes: API routes, Next.js internals, the search page (revalidate=0),
  // the opengraph-image route (force-dynamic), /wp-content (proxied backend media), and the
  // federation URLs (webfinger, wp-json/activitypub, /@name and their internal routes).
  async headers() {
    return [
      // ── CDN cache TTL ───────────────────────────────────────────────────────
      {
        // wp-content is excluded: it is proxied backend media (app/wp-content/uploads), not an HTML page,
        // so it keeps the backend's own cache headers instead of a one-year edge TTL.
        // So are the ActivityPub URLs the proxy answers (.well-known, wp-json/activitypub, /@name
        // and the internal activitypub/* routes it is rewritten to): they are per-request, and
        // /@name serves actor JSON to a fediverse server and a redirect to a browser at one URL.
        source: "/((?!api|_next|search|opengraph-image|wp-content|wp-json|\\.well-known|@|activitypub).*)",
        headers: [
          {
            key: "Surrogate-Control",
            value: "max-age=31536000",
          },
          {
            key: "Cache-Control",
            value: "s-maxage=31536000, stale-while-revalidate=31536000",
          },
        ],
      },

      // The actor id /?author=N answers ActivityPub JSON to a fediverse server and the home page
      // to a browser. The home page matches the TTL rule above, so this one comes after it (a
      // later rule wins for the same key) and keeps the edge from caching either variant.
      {
        source: "/",
        has: [{ type: "query", key: "author" }],
        headers: [
          { key: "Surrogate-Control", value: "no-store" },
          { key: "Cache-Control", value: "no-store" },
        ],
      },
    ];
  },

  // ActivityPub actor URLs that are also web pages. `/@name` (the profile) and `/?author=N` (the
  // actor id) are ordinary URLs a person visits, so a route handler cannot own them; only the
  // Accept header says a fediverse server is asking. beforeFiles runs before the filesystem, so the
  // page at the same URL does not answer first. Host and Accept reach the route unchanged, which is
  // what lets the proxy tell the backend which host the request came in on.
  async rewrites() {
    return {
      beforeFiles: [
        {
          source: "/@:name",
          has: [ACTIVITYPUB_ACCEPT],
          destination: "/activitypub/profile/:name",
        },
        {
          source: "/",
          // Digits only: the captured id is placed into a backend URL.
          has: [ACTIVITYPUB_ACCEPT, { type: "query", key: "author", value: "(?<author>\\d{1,10})" }],
          destination: "/activitypub/author/:author",
        },
      ],
    };
  },

  // Send WordPress login/admin paths to the WordPress backend.
  //
  // - /login, /admin and /dashboard are WordPress core's own aliases (wp_redirect_admin_locations)
  //   for wp-login.php / wp-admin; mapped the same way so they keep working.
  // - 307, not 308: a permanent redirect is cached by browsers indefinitely, and the backend host
  //   is expected to move. 307 also preserves the method, so a stray POST to wp-login.php survives.
  // - Query strings (redirect_to, action, _wpnonce…) are passed through by Next automatically.
  // - `missing` host (notOnBackendHost): if this app ever answers on the backend host itself,
  //   redirecting to that same host would loop forever.
  async redirects() {
    const toBackend = (source: string, path: string, has?: RouteHas[]) => ({
      source,
      destination: `${wpOrigin}${path}`,
      permanent: false,
      missing: notOnBackendHost,
      ...(has && { has }),
    });

    // RSS feeds. WordPress served them at the public host, so subscribers hold those URLs; this
    // app has no feed of its own. Every WordPress feed is `<anything>/feed[/<type>]` (the main
    // feed, comments, and each category, tag, series, author or post archive), and the backend
    // still generates them. Readers follow a redirect and keep the URL they subscribed to.
    const FEED_TYPES = "rss|rss2|atom|rdf";

    return [
      toBackend("/wp-admin/:path*", "/wp-admin/:path*"),
      ...WP_LOGIN_FILES.map((file) => toBackend(`/${file}`, `/${file}`)),
      toBackend("/login", "/wp-login.php"),
      toBackend("/admin", "/wp-admin/"),
      toBackend("/dashboard", "/wp-admin/"),
      toBackend("/feed", "/feed/"),
      toBackend(`/feed/:type(${FEED_TYPES})`, "/feed/:type/"),
      toBackend("/:path+/feed", "/:path+/feed/"),
      toBackend(`/:path+/feed/:type(${FEED_TYPES})`, "/:path+/feed/:type/"),
      // The older query-string form, /?feed=rss2, which feed readers still hold.
      toBackend("/", "/?feed=:feed", [{ type: "query", key: "feed", value: "(?<feed>.+)" }]),
      // A person following a profile link lands on the site, as WordPress did. ActivityPub requests
      // are excluded so they fall through to the rewrite. Not backend-bound, so no host guard.
      {
        source: "/@:name",
        destination: "/",
        permanent: false,
        missing: [ACTIVITYPUB_ACCEPT],
      },
    ];
  },

  // Image optimization for WordPress media (served via DigitalOcean CDN)
  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "sfo2.digitaloceanspaces.com",
        pathname: "/cdn.jazzsequence/**",
      },
      ...wpUploadPatterns,
    ],
  },
};

export default nextConfig;
