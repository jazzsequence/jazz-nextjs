import type { NextConfig } from "next";
// Relative path, not the `@/` alias: the alias is not resolved while the config is loaded.
import {
  WORDPRESS_ORIGIN as wpOrigin,
  PUBLIC_SITE_HOSTNAME as PUBLIC_SITE_HOST,
} from "./src/lib/wordpress/config";

// WordPress uploads, as next/image sees them. The backend host comes from WORDPRESS_BASE_URL so
// moving the backend needs no code change; the public site host stays because existing post
// content and stored featured-image URLs still point at it. A host is listed once when the two
// are the same.
type RemotePattern = NonNullable<NonNullable<NextConfig["images"]>["remotePatterns"]>[number];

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

// WordPress login/admin entry points. They live on the backend, never in this app.
const WP_LOGIN_FILES = ["wp-login.php", "wp-signup.php", "wp-activate.php", "wp-register.php"];

const nextConfig: NextConfig = {
  reactStrictMode: true,
  output: "standalone", // Required for Pantheon deployment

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
  // the opengraph-image route (force-dynamic), and /wp-content (proxied backend media).
  async headers() {
    return [
      // ── CDN cache TTL ───────────────────────────────────────────────────────
      {
        // wp-content is excluded: it is proxied backend media (see rewrites()), not an HTML page,
        // so it keeps the backend's own cache headers instead of a one-year edge TTL.
        source: "/((?!api|_next|search|opengraph-image|wp-content).*)",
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

    ];
  },

  // Proxy WordPress media to the backend. Existing post content and stored featured-image URLs
  // are absolute URLs on the public site host (https://jazzsequence.com/wp-content/uploads/...);
  // once that host serves this app they would 404, so the app fetches them from the backend and
  // the URL the browser sees does not change. The destination follows WORDPRESS_BASE_URL.
  async rewrites() {
    return [
      {
        source: "/wp-content/:path*",
        destination: `${wpOrigin}/wp-content/:path*`,
        missing: notOnBackendHost,
      },
    ];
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
    const toBackend = (source: string, path: string) => ({
      source,
      destination: `${wpOrigin}${path}`,
      permanent: false,
      missing: notOnBackendHost,
    });

    return [
      toBackend("/wp-admin/:path*", "/wp-admin/:path*"),
      ...WP_LOGIN_FILES.map((file) => toBackend(`/${file}`, `/${file}`)),
      toBackend("/login", "/wp-login.php"),
      toBackend("/admin", "/wp-admin/"),
      toBackend("/dashboard", "/wp-admin/"),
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
