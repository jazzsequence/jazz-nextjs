import type { NextConfig } from "next";

// Origin of the WordPress backend, resolved at build time from the same env vars the rest of
// the app uses, so moving WordPress to another host (e.g. app.jazzsequence.com) is an env-var
// change. The fallback is the current production backend.
const wpOrigin = (() => {
  const raw = process.env.WORDPRESS_BASE_URL || process.env.WORDPRESS_API_URL;
  if (raw) {
    try {
      return new URL(raw).origin;
    } catch {
      /* fall through to the default */
    }
  }
  return "https://jazzsequence.com";
})();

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
  // and the opengraph-image route (force-dynamic).
  async headers() {
    return [
      // ── CDN cache TTL ───────────────────────────────────────────────────────
      {
        source: "/((?!api|_next|search|opengraph-image).*)",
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

  // Send WordPress login/admin paths to the WordPress backend.
  //
  // - /login, /admin and /dashboard are WordPress core's own aliases (wp_redirect_admin_locations)
  //   for wp-login.php / wp-admin; mapped the same way so they keep working.
  // - 307, not 308: a permanent redirect is cached by browsers indefinitely, and the backend host
  //   is expected to move. 307 also preserves the method, so a stray POST to wp-login.php survives.
  // - Query strings (redirect_to, action, _wpnonce…) are passed through by Next automatically.
  // - `missing` host: if this app ever answers on the backend host itself (cutover window, or
  //   WORDPRESS_BASE_URL pointing at the frontend), redirecting to that same host would loop forever.
  async redirects() {
    const notOnBackendHost = [
      { type: "host" as const, value: new URL(wpOrigin).hostname.replace(/\./g, "\\.") },
    ];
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
      {
        protocol: "https",
        hostname: "jazzsequence.com",
        pathname: "/wp-content/uploads/**",
      },
    ],
  },
};

export default nextConfig;
