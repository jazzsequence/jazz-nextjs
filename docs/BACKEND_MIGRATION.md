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
- `https://app.jazzsequence.com` (custom subdomain, cleaner but requires DNS)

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
| `WORDPRESS_BASE_URL` | `https://app.jazzsequence.com` | The WordPress backend: every REST call (core, Games Collector, Accelerate, contact), backend-link rewriting, and the login/admin redirects |
| `REVALIDATE_SECRET` | — | On-demand ISR revalidation endpoint |
| `SLACK_WEBHOOK_URL` | — | Deployment Slack notifications |

Set `WORDPRESS_BASE_URL=<backend-host>` to point the frontend at the new backend. This is the primary migration lever, and the only one: the REST paths (`/wp-json/wp/v2`, `/wp-json/gc/v1`, …) are fixed in `src/lib/wordpress/config.ts`, so no variable spells them out.

The older `WORDPRESS_API_URL` and `GC_API_URL` are no longer read.

---

## What Needs Code Changes

### 1. `next.config.ts` — image remote patterns

`next/image` only optimises images from hosts listed in `images.remotePatterns`. The `/wp-content/uploads/**` pattern is built from `WORDPRESS_BASE_URL` (protocol, hostname and port), so rebuilding with `WORDPRESS_BASE_URL=<backend-host>` allows the new backend with no code change. Two other hosts stay in the list:

- `sfo2.digitaloceanspaces.com` — the CDN the media library offloads to.
- `jazzsequence.com` — the public site, because existing post content and stored featured-image URLs still point at it. It is listed once when it is also the backend.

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
- `src/lib/wordpress/client.ts` — `fetchMenuItems` resolves menu URLs (see below)
- `next.config.ts` — `redirects()` target for WordPress login/admin paths (see below)

These fall back to `app.jazzsequence.com` when the variable is absent.

### WordPress login/admin redirects

Requests to WordPress login and admin paths are redirected to the backend, so the frontend never 404s on them once it owns the public domain:

- `/wp-admin` and everything under it
- `/wp-login.php`, `/wp-signup.php`, `/wp-activate.php`, `/wp-register.php`
- WordPress core's aliases: `/login` → `wp-login.php`, `/admin` and `/dashboard` → `/wp-admin/`

Things a migrator needs to know:

- **The target is fixed at build time.** It comes from `WORDPRESS_BASE_URL`, falling back to `https://app.jazzsequence.com`. Changing the variable needs a rebuild and deploy before the redirect follows.
- **They are 307s, not 308s**, so a browser never caches a redirect to a backend host that may move. Query strings (`redirect_to`, `action`, …) pass through.
- **A host guard prevents loops.** The rules are skipped on the backend host itself, so if the frontend ever answers on the host the variable names (during the cutover window, say), `/wp-admin` does not redirect to itself.
- **They are not cached by the CDN.** The year-long `Surrogate-Control` rule in `next.config.ts` is not applied to redirect responses, so a stale backend host is not served after a change.
- `/login`, `/admin` and `/dashboard` would shadow a WordPress page with the same slug. None exists today.

### Links on the public host

WordPress keeps writing links, menu items and stored image URLs with the public host (`WP_HOME`, `jazzsequence.com`) after the backend moves to another host. A link on either host therefore belongs to this site. `WORDPRESS_LINK_HOSTNAMES` in `config.ts` is the de-duplicated pair of the backend host and `PUBLIC_SITE_HOSTNAME`, and both the menu transform and `PostContent`'s link rewriting match against it. The public host is the site's identity, not the backend, so it is a constant and not read from the environment.

`PUBLIC_SITE_ORIGIN` (`https://` plus that host) is what the site calls itself in `robots.txt`, the sitemap, canonical metadata, JSON-LD and `og:image`. It is a constant for the same reason, and no environment variable overrides it. `NEXT_PUBLIC_SITE_URL` used to drive these and was set to the pre-migration `next.` host on Pantheon, so every one of them named a host that was not the public site, and a sitemap listing another host's URLs is rejected by search engines. The variable is no longer read by the app, so its Pantheon secret has no effect and can be deleted.

### Menu URLs

`Navigation` is a client component, and environment variables without the `NEXT_PUBLIC_` prefix are not in the browser bundle, so it cannot know the backend host. `fetchMenuItems` therefore resolves each item's URL on the server and returns already-resolved paths. The transform inside `Navigation` is only a fallback for a URL that arrives unresolved.

### `/wp-content/uploads`

Media that content still links to on the public host (`https://jazzsequence.com/wp-content/uploads/...`) is fetched from the backend by a route handler, `app/wp-content/uploads/[...path]/route.ts`, which calls `proxyUpload` in `src/lib/wordpress/uploads-proxy.ts`. The browser's URL does not change. Only uploads are served: plugin and theme files under `/wp-content` return 404.

It is a handler and not a `next.config.ts` rewrite because a rewrite forwards the visitor's request headers verbatim. Pantheon's edge adds `CF-Connecting-IP`, and the backend's own Cloudflare zone answers any request carrying it with a 403 ("DNS points to prohibited IP"). A rewrite also cannot coexist with the handler: Next evaluates rewrites before dynamic routes, so a rewrite on the same path shadows it.

- **The upstream request is built from an allowlist.** Only `Range`, `If-Range`, `If-None-Match` and `If-Modified-Since` are sent, so cookies, `CF-*` and `X-Forwarded-*` headers never reach the backend. The query string is dropped.
- **Responses keep the backend's cache policy.** Content type, `Content-Disposition`, `Cache-Control`, `Expires`, `ETag`, `Last-Modified` and the range headers are passed through, so conditional (304) requests work. `/wp-content` is excluded from the year-long page `Surrogate-Control` rule in `next.config.ts` for that reason. Cookies and the backend's server headers are not passed on, and `X-Content-Type-Options: nosniff` is added.
- **Responses have no `Content-Length`.** Next removes `Content-Length`, `Content-Encoding` and `Transfer-Encoding` from the responses this route sends (`send-response.js`, in the Next version installed when this was written), so the body is streamed without a length. The handler forwards `Range` to the backend and passes its 206 and `Content-Range` back, and run locally the app returns 206. Behind Pantheon's edge on Dev, a `Range` request was answered with 200 and the whole file. Do not rely on range requests (seeking in audio or video, for example) through this route.
- **Only GET and HEAD are served.** POST, PUT, PATCH and DELETE are answered 405. `OPTIONS` is answered by Next itself with 204 and an `Allow` header.
- **Paths are checked before the backend is contacted.** An empty path, or an empty segment, or a segment that is `.`, `..`, or contains a slash, backslash or NUL, or cannot be encoded, is a 404.
- **Same loop guard as the redirects.** The handler answers 404 when the request is for the backend host itself.
- **Failures are explicit.** A backend that does not answer in time gives 504 and a network error gives 502. A backend redirect also gives 502, because redirects are not followed.
- **Changing the backend** by setting `WORDPRESS_BASE_URL` needs a rebuild and deploy, as for the other uses.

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
- **A malformed value fails the build.** It does not fall back to the default: that would quietly send traffic and the login redirects to a backend nobody configured. The error names the variable.
- **It is read at build time.** Changing it needs a rebuild and deploy.

`WORDPRESS_BASE_URL` is the single source of truth. The older `WORDPRESS_API_URL` and `GC_API_URL` are ignored.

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

7. Set `WORDPRESS_BASE_URL` to the backend host
8. Confirm the image remote patterns allow the backend host (they follow `WORDPRESS_BASE_URL`; see above)
9. Update `.mcp.json` endpoint
10. Rebuild and deploy the Next.js frontend
11. Test all page types: homepage, posts, pages, archives, games
12. Verify images load (CDN and direct wp-content URLs from new backend)
13. Test on-demand revalidation endpoint
14. Test MCP server connectivity

### DNS (if using custom subdomain)

15. Add `app.jazzsequence.com` CNAME → Pantheon backend environment
16. Add custom domain on the Pantheon backend site
17. Verify HTTPS cert on subdomain
18. Move `jazzsequence.com` itself last, once this app is promoted to Live: attach it to the Live environment, add the ownership TXT record and the certificate CNAME that `terminus gcdn:dns <site>.live` prints, confirm with `terminus gcdn:verify <site>.live jazzsequence.com`, then point the apex at Pantheon. Visitors see Cloudflare error 1014 from the moment the proxied record goes in until Cloudflare marks the hostname active, so keep the previous apex record to hand for rollback and re-run `gcdn:verify` until it reports active.

If using a Pantheon platform domain (`*.pantheonsite.io`), skip steps 15–17.

---

*Last updated: 2026-12-14*
