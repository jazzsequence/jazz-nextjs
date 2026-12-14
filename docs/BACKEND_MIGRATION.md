# Backend Migration Guide

How to decouple the WordPress backend from `jazzsequence.com` so this Next.js app becomes the sole occupant of that domain. WordPress moves to a separate URL — a Pantheon platform domain, a custom subdomain, or any other host.

---

## Goal State

```
jazzsequence.com                          → Next.js frontend (Pantheon) — ONLY this
<backend-url>/wp-json/                    → WordPress REST API
<backend-url>/wp-admin/                   → WordPress admin (unchanged)
sfo2.digitaloceanspaces.com/cdn.jazzsequence/ → Media CDN (unchanged, or move later)
```

The backend URL can be anything — e.g.:
- `https://live-jazzsequence-backend.pantheonsite.io` (Pantheon platform domain, simplest)
- `https://cms.jazzsequence.com` (custom subdomain, cleaner but requires DNS)

---

## WordPress URL Configuration

WordPress has two distinct URL settings. This is what makes headless work:

| Setting | Value | Controls |
|---|---|---|
| `WP_SITEURL` | `https://<backend-url>` | wp-admin, wp-json, wp-content paths |
| `WP_HOME` | `https://jazzsequence.com` | where WordPress thinks the public site lives |

When `WP_HOME` ≠ `WP_SITEURL`, WordPress automatically redirects non-admin / non-REST-API frontend requests from the backend URL to `WP_HOME`. So `<backend-url>/some-post/` → 301 → `jazzsequence.com/some-post/`. The REST API and wp-admin are **not** redirected.

Set these in `wp-config.php` (or Pantheon environment variables):

```php
define( 'WP_SITEURL', 'https://live-jazzsequence-backend.pantheonsite.io' );
define( 'WP_HOME',    'https://jazzsequence.com' );
```

### What this means for content

- **Internal post links** in content: generated from `WP_HOME` (`jazzsequence.com`) — already correct
- **Media/image URLs**: generated from `WP_SITEURL` (`<backend-url>/wp-content/uploads/...`) — the Next.js app needs to allow this domain for image optimization (see `next.config.ts` below)
- **CDN images**: WP Offload Media rewrites these to the CDN URL regardless of `WP_SITEURL` — unaffected

---

## What's Already Environment-Variable-Controlled

These are **already configurable** — no code changes needed:

| Variable | Default | Controls |
|---|---|---|
| `WORDPRESS_BASE_URL` | `https://jazzsequence.com` | The WordPress backend: every REST call (core, Games Collector, Accelerate, contact), backend-link rewriting, and the login/admin redirects |
| `REVALIDATE_SECRET` | — | On-demand ISR revalidation endpoint |
| `SLACK_WEBHOOK_URL` | — | Deployment Slack notifications |

Set `WORDPRESS_BASE_URL=<backend-host>` to point the frontend at the new backend. This is the primary migration lever, and the only one: the REST paths (`/wp-json/wp/v2`, `/wp-json/gc/v1`, …) are fixed in `src/lib/wordpress/config.ts`, so no variable spells them out.

The older `WORDPRESS_API_URL` is still honoured when `WORDPRESS_BASE_URL` is unset (reduced to its origin), so an existing deployment keeps working until its secrets are updated. `GC_API_URL` is no longer read.

---

## What Needs Code Changes

### 1. `next.config.ts` — image remote patterns

The backend domain must be in `remotePatterns` for `next/image` to serve images from it:

```ts
// next.config.ts — make remotePatterns configurable
import { WORDPRESS_HOSTNAME as backendHostname } from "./src/lib/wordpress/config";

images: {
  remotePatterns: [
    {
      protocol: 'https',
      hostname: 'sfo2.digitaloceanspaces.com',
      pathname: '/cdn.jazzsequence/**',
    },
    {
      protocol: 'https',
      hostname: backendHostname,
      pathname: '/wp-content/uploads/**',
    },
  ]
}
```

This is the one place still hardcoded: `remotePatterns` in `next.config.ts` names `jazzsequence.com` literally. With this change, rebuilding with `WORDPRESS_BASE_URL=<backend-host>` will configure the image optimizer correctly.

### 2. CORS on the WordPress backend

The backend must allow REST API requests from `jazzsequence.com`. Add to the backend's nginx config or via plugin:

```nginx
add_header Access-Control-Allow-Origin "https://jazzsequence.com";
add_header Access-Control-Allow-Methods "GET, POST, OPTIONS";
add_header Access-Control-Allow-Headers "Authorization, Content-Type";
```

Or use the `wp-cors` plugin configured to allow the frontend origin.

### 3. MCP server — `.mcp.json`

Update the endpoint:

```json
{
  "mcpServers": {
    "jazzsequence-wordpress": {
      "url": "https://<backend-url>/wp-json/mcp/mcp-adapter-default-server"
    }
  }
}
```

---

## Code Already Parameterized (Completed)

Everything that talks to the backend takes its origin and paths from `src/lib/wordpress/config.ts`, the only file that reads the backend env vars:

- `src/lib/wordpress/client.ts`, `comments.ts`, `greeting.ts`, `site-info.ts` — REST calls
- `app/api/comments`, `app/api/contact`, `app/api/oembed` — server-side calls to WordPress
- `src/lib/url-transform.ts` — menu URL hostname check
- `src/components/PostContent.tsx` — `rewriteInternalLinks` regexes
- `next.config.ts` — `redirects()` target for WordPress login/admin paths (see below)

These fall back to `jazzsequence.com` when the variable is absent.

### WordPress login/admin redirects

Requests to WordPress login and admin paths are redirected to the backend, so the frontend never 404s on them once it owns the public domain:

- `/wp-admin` and everything under it
- `/wp-login.php`, `/wp-signup.php`, `/wp-activate.php`, `/wp-register.php`
- WordPress core's aliases: `/login` → `wp-login.php`, `/admin` and `/dashboard` → `/wp-admin/`

Things a migrator needs to know:

- **The target is fixed at build time.** It comes from `WORDPRESS_BASE_URL`, falling back to the origin of the legacy `WORDPRESS_API_URL`, then `https://jazzsequence.com`. Changing the variable needs a rebuild and deploy before the redirect follows.
- **They are 307s, not 308s**, so a browser never caches a redirect to a backend host that may move. Query strings (`redirect_to`, `action`, …) pass through.
- **A host guard prevents loops.** The rules are skipped on the backend host itself, so if the frontend ever answers on the host the variable names (during the cutover window, say), `/wp-admin` does not redirect to itself.
- **They are not cached by the CDN.** The year-long `Surrogate-Control` rule in `next.config.ts` is not applied to redirect responses, so a stale backend host is not served after a change.
- `/login`, `/admin` and `/dashboard` would shadow a WordPress page with the same slug. None exists today.

---

## Environment Variable

Set one variable, in `.env.local` for local dev and in Pantheon secrets for production:

```bash
# The WordPress backend. A bare hostname is enough: https is assumed.
WORDPRESS_BASE_URL=live-jazzsequence-backend.pantheonsite.io
```

How the value is read:

- **No scheme means https.** Give an explicit scheme only to override it, e.g. `http://localhost:8080` for a local WordPress.
- **Only the origin is kept.** A path, query string or trailing slash is dropped, so `https://app.jazzsequence.com/wp-json/` and `app.jazzsequence.com` mean the same thing.
- **A malformed value fails the build.** It does not fall back to `jazzsequence.com`: that would quietly send traffic and the login redirects to a backend nobody configured. The error names the variable.
- **It is read at build time.** Changing it needs a rebuild and deploy.

`WORDPRESS_BASE_URL` is the single source of truth. Remove `WORDPRESS_API_URL` and `GC_API_URL` from Pantheon secrets once it is set; the first is only a fallback, the second is ignored.

---

## Social / ActivityPub URLs

`OpenSocialFollow.tsx` and `Footer.tsx` contain personal social links including `@jazzsequence@jazzsequence.com` for ActivityPub federation. These reference the **frontend** domain (`jazzsequence.com`), not the backend, and are intentionally static — they do not change.

---

## Migration Steps

### Pantheon: Move WordPress to a New Site

1. Create a new Pantheon site for the backend (e.g. `jazzsequence-backend`)
2. Clone database and files from the current WordPress install
3. Set `WP_SITEURL` and `WP_HOME` in `wp-config.php` (or Pantheon environment variables)
4. Do **not** run a WP-CLI search-replace for the domain — `WP_HOME` being set to `jazzsequence.com` means internal post links are already correct
5. Verify REST API responds at `https://<backend-url>/wp-json/`
6. Configure CORS

### Update Next.js Frontend

7. Set `WORDPRESS_BASE_URL` in Pantheon secrets, and remove `WORDPRESS_API_URL` and `GC_API_URL`
8. Update `next.config.ts` image remote patterns (see above)
9. Update `.mcp.json` endpoint
10. Rebuild and deploy the Next.js frontend
11. Test all page types: homepage, posts, pages, archives, games
12. Verify images load (CDN and direct wp-content URLs from new backend)
13. Test on-demand revalidation endpoint
14. Test MCP server connectivity

### DNS (if using custom subdomain)

15. Add `cms.jazzsequence.com` CNAME → Pantheon backend environment
16. Add custom domain on the Pantheon backend site
17. Verify HTTPS cert on subdomain
18. `jazzsequence.com` DNS already points at Pantheon Next.js — no change needed

If using a Pantheon platform domain (`*.pantheonsite.io`), skip steps 15–17.

---

*Last updated: 2026-12-14*
