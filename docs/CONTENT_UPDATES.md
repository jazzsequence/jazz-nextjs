# Content Update Strategy

This document explains how the Next.js frontend stays in sync with WordPress content changes.

## Overview

Content freshness is handled by two complementary mechanisms:

1. **ISR (Incremental Static Regeneration)** — background revalidation on a timer (1 hour by default)
2. **On-demand revalidation** — instant revalidation triggered by a WordPress mu-plugin when content is published or updated

## 1. ISR — Incremental Static Regeneration

All routes use `export const revalidate = 3600` (1 hour). After the interval expires, the next request triggers a background rebuild — the user gets the cached page immediately, and subsequent requests get the fresh version.

On Pantheon, pages that render the footer revalidate on the shorter window of the footer's GitHub commit lookup (`LOOKUP_REVALIDATE_SECONDS` in `src/lib/build-info.ts`), because Next uses the shortest `revalidate` among a page's fetches. The WordPress fetches on those pages keep their own caches. See "Footer build info" in `docs/configuration/DEPLOYMENT.md`.

ISR is the safety net. On-demand revalidation handles the common case of intentional publishes.

**ISR is already fully implemented** across all routes:
- `/` — homepage
- `/posts`, `/posts/[slug]`, `/posts/page/[page]`
- `/[slug]`, `/[slug]/[child]` — WordPress pages
- `/games`
- `/media`, `/media/[slug]`, `/media/page/[page]`
- `/tag/[slug]`, `/category/[slug]`
- `app/sitemap.ts` — `export const revalidate = 3600` (sitemap regenerates hourly)
- `app/icon.tsx`, `app/apple-icon.tsx` — favicon/apple-touch-icon, sourced from the WordPress Site Icon. ISR-only: no webhook triggers on it, so a WP admin changing the Site Icon takes up to an hour to appear rather than being instant. Falls back to a transparent pixel if WordPress or the CDN is unreachable, rather than failing the build.

Cache tags are used for grouped invalidation — e.g., all pages tagged `posts` can be revalidated together when any post is published.

## 2. On-Demand Revalidation

### Next.js Endpoint

`POST /api/revalidate` — implemented at `app/api/revalidate/route.ts`.

**Authentication**: `X-Revalidate-Secret` header must match `REVALIDATE_SECRET` env var (set in Pantheon secrets).

**Payload formats** (both work, can be combined):

```bash
# Explicit path + tag (generic)
curl -X POST https://live-jazz-nextjs15.pantheonsite.io/api/revalidate \
  -H "X-Revalidate-Secret: $REVALIDATE_SECRET" \
  -H "Content-Type: application/json" \
  -d '{"path": "/posts/my-post", "tag": "posts"}'

# WordPress-native (auto-computes paths and tags from post type)
curl -X POST https://live-jazz-nextjs15.pantheonsite.io/api/revalidate \
  -H "X-Revalidate-Secret: $REVALIDATE_SECRET" \
  -H "Content-Type: application/json" \
  -d '{"post_type": "post", "post_slug": "my-post"}'

# Multi-tag
curl -X POST https://live-jazz-nextjs15.pantheonsite.io/api/revalidate \
  -H "X-Revalidate-Secret: $REVALIDATE_SECRET" \
  -H "Content-Type: application/json" \
  -d '{"tags": ["menu", "header"]}'
```

**post_type → path/tag mapping**:

| post_type | paths revalidated | tags revalidated |
|-----------|-------------------|------------------|
| `post` | `/posts/<slug>` | `posts`, `post-<slug>` |
| `page` | `/<slug>` | `pages`, `page-<slug>` |
| `gc_game` | `/games` | `games`, `game-<slug>` |
| `media` | `/media/<slug>` | `media`, `media-<slug>` |
| other | _(no-op)_ | _(no-op)_ |

**Response**:
```json
{
  "success": true,
  "revalidated": true,
  "paths": ["/posts/my-post"],
  "tags": ["posts", "post-my-post"],
  "timestamp": "2026-03-20T14:00:00.000Z"
}
```

### WordPress Plugin

`scripts/wordpress-revalidation-plugin.php` — installed as a mu-plugin on the WordPress backend (app.jazzsequence.com) at `wp-content/mu-plugins/headless-revalidation.php`. Activates automatically; no WP admin setup required.

**Hooks**:
- `save_post` — fires on publish/update/trash. Sends `post_type` + `post_slug` to the Next.js endpoint. Skips autosaves, revisions, and non-publish/trash statuses. Strips `__trashed` suffix from slug on trash.
- `wp_update_nav_menu` — fires when menus change. Revalidates `menu` and `header` tags so navigation updates immediately.

**Configuration** (add to `wp-config.php` on the WordPress backend):
```php
define( 'NEXTJS_SITE_URL', 'https://live-jazz-nextjs15.pantheonsite.io' );
define( 'NEXTJS_REVALIDATE_SECRET', 'same-value-as-REVALIDATE_SECRET-in-pantheon' );
```

Requests are fire-and-forget (`blocking: false`) — the webhook does not slow down post saves.

## Environment Variables

| Location | Variable | Purpose |
|----------|----------|---------|
| Pantheon secrets (Next.js) | `REVALIDATE_SECRET` | Auth token for the revalidate endpoint |
| WordPress `wp-config.php` | `NEXTJS_SITE_URL` | URL of the Next.js site to revalidate |
| WordPress `wp-config.php` | `NEXTJS_REVALIDATE_SECRET` | Must match `REVALIDATE_SECRET` exactly |

## Cache Tags Reference

Tags used across the codebase for grouped invalidation:

| Tag | What it covers |
|-----|----------------|
| `posts` | All post archive pages + homepage |
| `post-<slug>` | Individual post page |
| `pages` | Orphaned — no route or cache entry is tagged `pages` (there's no WordPress-pages archive/listing route to group). The webhook still emits `revalidateTag('pages')` on every page publish (see the mapping table above), but it has no effect. Individual pages invalidate via `page-<slug>` instead. |
| `page-<slug>` | Individual page route |
| `games` | Games archive |
| `game-<slug>` | Individual game (not a separate route, but tagged for future use) |
| `media` | Media archive pages (`/media`, `/media/page/[page]`) |
| `media-<slug>` | Individual media item page (`/media/[slug]`) |
| `media-type` | The media type filter pills on `/media` — bust this after adding, renaming or emptying a `media_type` term |
| `menu`, `header` | All pages that include navigation |
| `tag-<slug>` | Tag archive page |
| `category-<slug>` | Category archive page |
| `site-info` | `src/lib/wordpress/site-info.ts`'s WP-root-endpoint fetch. Governs `app/layout.tsx`'s `<title>`/meta description/OG `siteName`/JSON-LD `siteName` (used on every page), `app/opengraph-image.tsx`'s tagline, and `app/icon.tsx`/`app/apple-icon.tsx`'s Site Icon. ISR-only (1h) — no webhook path revalidates it on demand. |

## Troubleshooting

### Content not updating after publish

1. Check that `NEXTJS_SITE_URL` and `NEXTJS_REVALIDATE_SECRET` are set in WordPress `wp-config.php`
2. Verify the WordPress mu-plugin is loaded: `wp plugin list --status=must-use` (via Terminus)
3. Test the endpoint manually:
   ```bash
   curl -X POST https://live-jazz-nextjs15.pantheonsite.io/api/revalidate \
     -H "X-Revalidate-Secret: $REVALIDATE_SECRET" \
     -H "Content-Type: application/json" \
     -d '{"path": "/posts/your-slug"}'
   ```
4. ISR fallback: content will update within 1 hour regardless

### Endpoint returns 401

Two different causes — check which one you have before hunting for a mismatch:

**Some requests 401, others succeed** — secret mismatch. Confirm
`NEXTJS_REVALIDATE_SECRET` in wp-config.php equals `REVALIDATE_SECRET` in Pantheon
secrets exactly (no trailing spaces).

**Every request 401s, including known-good ones** — the Next.js side has no
`REVALIDATE_SECRET` set, or it is set to an empty string. The route rejects everything
when its own secret is unset, by design: it previously compared two undefined values,
matched, and **accepted unauthenticated purge requests**. Look for
`REVALIDATE_SECRET is not configured` in the Pantheon logs to confirm, then set the
secret on the environment.

### Endpoint returns 500

Check Next.js logs: `terminus node:logs:build:list jazz-nextjs15.live`

## Security

- Secret is stored in Pantheon Secrets Manager (write-only, not readable via Terminus)
- Endpoint rejects all requests without valid secret header
- WordPress plugin uses `wp_json_encode` and `wp_remote_post` (safe defaults)
- Plugin is fire-and-forget — no sensitive data returned to WordPress

## Last Updated
2026-04-03
