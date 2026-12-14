/**
 * E2E tests — WordPress oEmbed rendering
 *
 * Verifies that embed content in real posts renders with the correct
 * class hierarchy, that iframes load, and that social scripts are
 * injected for script-driven providers.
 *
 * Posts confirmed via WordPress MCP:
 *
 *   Gutenberg block embeds (wp-block-embed-* CSS class structure):
 *     wordcamp-canada-eh      → YouTube (9:16)
 *     binary-jazz             → Twitter + YouTube (16:9)
 *     why-you-should-care-about-whats-happening-with-portlands-professional-soccer-teams
 *                             → Twitter (additional post with multiple tweets)
 *     gene                    → Spotify
 *     disclosing-ai-use       → WordPress native wp-embed (communitycode.dev)
 *     i-was-on-the-wp-tavern-podcast → WordPress native wp-embed (wptavern.com)
 *
 *   Older raw iframe embeds (no Gutenberg block classes, still rendered via PostContent):
 *     free-download-beyonce-end-of-time-2-step-remix-by-jazzsequence → SoundCloud iframe
 *     teh-s3quence-halloween-2015 → Mixcloud iframe
 *
 *   No Gutenberg block posts found for:
 *     Vimeo, DailyMotion, VideoPress, WordPress.tv, ReverbNation,
 *     TikTok, Instagram, Imgur, Tumblr, Reddit, SlideShare, Flickr
 *     — these are covered by unit tests (EmbedBlock + SocialScriptLoader)
 */

import { test, expect } from './fixtures';

const TWITTER_POST = '/posts/why-you-should-care-about-whats-happening-with-portlands-professional-soccer-teams';

// ── YouTube ─────────────────────────────────────────────────────────────────────

test.describe('Embed — YouTube', () => {
  test('renders iframe with youtube.com/embed src', async ({ page }) => {
    await page.goto('/posts/wordcamp-canada-eh', { waitUntil: 'domcontentloaded' });
    await page.waitForLoadState('domcontentloaded');

    const iframe = page.locator('.wp-block-embed-youtube iframe').first();
    await expect(iframe).toBeVisible();
    const src = await iframe.getAttribute('src');
    expect(src).toContain('youtube.com/embed');
  });

  test('figure has is-type-video, is-provider-youtube, wp-has-aspect-ratio classes', async ({ page }) => {
    await page.goto('/posts/wordcamp-canada-eh', { waitUntil: 'domcontentloaded' });
    await page.waitForLoadState('domcontentloaded');

    const figure = page.locator('figure.wp-block-embed-youtube').first();
    await expect(figure).toBeVisible();
    await expect(figure).toHaveClass(/is-type-video/);
    await expect(figure).toHaveClass(/is-provider-youtube/);
    await expect(figure).toHaveClass(/wp-has-aspect-ratio/);
  });

  test('binary-jazz 16:9 YouTube embed has correct aspect ratio class', async ({ page }) => {
    await page.goto('/posts/binary-jazz', { waitUntil: 'domcontentloaded' });
    await page.waitForLoadState('domcontentloaded');

    const figure = page.locator('figure.wp-block-embed-youtube.wp-embed-aspect-16-9').first();
    await expect(figure).toBeAttached();
    const iframe = figure.locator('iframe');
    await expect(iframe).toBeVisible();
    const src = await iframe.getAttribute('src');
    expect(src).toContain('youtube.com/embed');
  });
});

// ── Twitter / X ─────────────────────────────────────────────────────────────────

test.describe('Embed — Twitter/X', () => {
  test('figure has is-type-rich and is-provider-twitter classes', async ({ page }) => {
    await page.goto(TWITTER_POST, { waitUntil: 'domcontentloaded' });
    await page.waitForLoadState('domcontentloaded');

    const figure = page.locator('figure.wp-block-embed-twitter').first();
    await expect(figure).toBeAttached();
    await expect(figure).toHaveClass(/is-provider-twitter/);
    await expect(figure).toHaveClass(/is-type-rich/);
  });

  test('injects Twitter widgets.js via SocialScriptLoader', async ({ page }) => {
    await page.goto(TWITTER_POST, { waitUntil: 'domcontentloaded' });

    // No networkidle: toBeAttached() auto-retries until SocialScriptLoader injects the
    // script, and Twitter's widgets.js keeps connections open so the network may never idle.
    const script = page.locator('script[data-social-embed="twitter"]');
    await expect(script).toBeAttached();
  });

  test('binary-jazz has multiple Twitter embed figures', async ({ page }) => {
    await page.goto('/posts/binary-jazz', { waitUntil: 'domcontentloaded' });
    await page.waitForLoadState('domcontentloaded');

    const figures = page.locator('figure.wp-block-embed-twitter');
    const count = await figures.count();
    expect(count).toBeGreaterThan(1);
  });
});

// ── Spotify ─────────────────────────────────────────────────────────────────────

test.describe('Embed — Spotify', () => {
  test('figure has is-type-rich and is-provider-spotify classes', async ({ page }) => {
    await page.goto('/posts/gene', { waitUntil: 'domcontentloaded' });
    await page.waitForLoadState('domcontentloaded');

    const figure = page.locator('figure.wp-block-embed-spotify').first();
    await expect(figure).toBeAttached();
    await expect(figure).toHaveClass(/is-provider-spotify/);
    await expect(figure).toHaveClass(/is-type-rich/);
  });

  test('renders iframe with open.spotify.com/embed src', async ({ page }) => {
    await page.goto('/posts/gene', { waitUntil: 'domcontentloaded' });
    await page.waitForLoadState('domcontentloaded');

    const iframe = page.locator('.wp-block-embed-spotify iframe').first();
    await expect(iframe).toBeVisible();
    const src = await iframe.getAttribute('src');
    expect(src).toContain('open.spotify.com/embed');
  });
});

// ── SoundCloud (old-format raw iframe) ─────────────────────────────────────────

test.describe('Embed — SoundCloud (raw iframe)', () => {
  // This post predates Gutenberg — uses raw <iframe src="w.soundcloud.com/player/...">
  // DOMPurify allows iframes; the iframe renders even without wp-block-embed classes.
  test('renders SoundCloud iframe', async ({ page }) => {
    await page.goto('/posts/free-download-beyonce-end-of-time-2-step-remix-by-jazzsequence', { waitUntil: 'domcontentloaded' });
    await page.waitForLoadState('domcontentloaded');

    const iframe = page.locator('iframe[src*="soundcloud.com"]').first();
    await expect(iframe).toBeVisible();
    const src = await iframe.getAttribute('src');
    expect(src).toContain('soundcloud.com');
  });

  test('post renders without console errors', async ({ page }) => {
    const consoleErrors: string[] = [];
    page.on('console', msg => {
      if (msg.type() === 'error') {
        const text = msg.text();
        const isThirdParty = ['soundcloud.com', 'sndcdn.com'].some(d => text.includes(d))
          // Chrome logs "Permissions policy violation: unload is not allowed in this
          // document." for the SoundCloud player iframe. It names no domain, so the list
          // above does not match it. Same message class as the error-resilience test below.
          || text.startsWith('Permissions policy violation');
        if (!isThirdParty) consoleErrors.push(text);
      }
    });

    await page.goto('/posts/free-download-beyonce-end-of-time-2-step-remix-by-jazzsequence', { waitUntil: 'domcontentloaded' });
    await page.waitForLoadState('load');

    expect(consoleErrors).toHaveLength(0);
  });
});

// ── Mixcloud (old-format raw iframe) ───────────────────────────────────────────

// `waitUntil: 'domcontentloaded'` on every goto in this file is deliberate. The default
// is 'load', which does not resolve until every subresource has settled — including the
// third-party embeds these tests exist to exercise (Mixcloud, Twitter, YouTube). That
// makes navigation time depend on servers we do not control, and on a cold PR
// environment the first render of a route can add ~12s on top. Every goto here was
// already followed by waitForLoadState('domcontentloaded'), so this matches the
// intent the file always had. Most assertions below use web-first expects, which
// retry. The exception is the error-resilience block, whose tests register
// page.on('response') / page.on('console') listeners and MUST wait for 'load'
// before asserting — a listener only reports what happened before the assertion
// ran, so asserting at DCL makes it vacuously true. See the comment there.

test.describe('Embed — Mixcloud (raw iframe)', () => {
  // Pre-Gutenberg post — uses raw <iframe src="mixcloud.com/widget/iframe/...">
  test('renders Mixcloud iframe', async ({ page }) => {
    await page.goto('/posts/teh-s3quence-halloween-2015', { waitUntil: 'domcontentloaded' });
    await page.waitForLoadState('domcontentloaded');

    const iframe = page.locator('iframe[src*="mixcloud.com"]').first();
    await expect(iframe).toBeVisible();
    const src = await iframe.getAttribute('src');
    expect(src).toContain('mixcloud.com');
  });

  test('post loads and renders the iframe without a 500 error', async ({ page }) => {
    // Old embeds may produce browser console warnings (mixed content, CORS, etc.)
    // We verify the page itself loads OK — no 500 error, article is present.
    const response = await page.goto('/posts/teh-s3quence-halloween-2015', { waitUntil: 'domcontentloaded' });
    await page.waitForLoadState('domcontentloaded');

    expect(response?.status()).toBeLessThan(500);
    await expect(page.locator('article')).toBeAttached();
    const iframe = page.locator('iframe[src*="mixcloud.com"]').first();
    await expect(iframe).toBeAttached();
  });
});

// ── WordPress native post embed ─────────────────────────────────────────────────

test.describe('Embed — WordPress native post embed (is-type-wp-embed)', () => {
  // is-type-wp-embed figures are intercepted by PostContent and replaced with
  // WPEmbedCard → ArticleCard. We verify the ArticleCard rendered correctly.
  test('disclosing-ai-use renders wp-embed as an ArticleCard', async ({ page }) => {
    await page.goto('/posts/disclosing-ai-use', { waitUntil: 'domcontentloaded' });
    await page.waitForLoadState('domcontentloaded');

    // WPEmbedCard shows a loading skeleton first, then the card
    // Wait for the card's article element (not the loading skeleton)
    await page.waitForSelector('article', { timeout: 10000 });
    const card = page.locator('article').first();
    await expect(card).toBeAttached();
    // Card should contain a link to the external article
    const link = card.locator('a[href*="communitycode.dev"], a[href*="community"]').first();
    await expect(link).toBeAttached();
  });

  test('wp-tavern podcast post renders wp-embed as an ArticleCard', async ({ page }) => {
    await page.goto('/posts/i-was-on-the-wp-tavern-podcast', { waitUntil: 'domcontentloaded' });
    await page.waitForLoadState('domcontentloaded');

    await page.waitForSelector('article', { timeout: 10000 });
    const card = page.locator('article').first();
    await expect(card).toBeAttached();
    // Card should link to the WP Tavern post
    const link = card.locator('a[href*="wptavern.com"]').first();
    await expect(link).toBeAttached();
  });
});

// ── General embed structure ─────────────────────────────────────────────────────

test.describe('Embed — figure class hierarchy', () => {
  test('wp-block-embed figures in article use the standard wrapper structure', async ({ page }) => {
    await page.goto('/posts/binary-jazz', { waitUntil: 'domcontentloaded' });
    await page.waitForLoadState('domcontentloaded');

    // At least one embed should have the standard wp-block-embed__wrapper child structure
    const embedWithWrapper = page.locator('article .wp-block-embed .wp-block-embed__wrapper').first();
    await expect(embedWithWrapper).toBeAttached();
  });

  test('video embeds have wp-has-aspect-ratio class', async ({ page }) => {
    await page.goto('/posts/binary-jazz', { waitUntil: 'domcontentloaded' });
    await page.waitForLoadState('domcontentloaded');

    const videoEmbed = page.locator('article .wp-block-embed-youtube.wp-has-aspect-ratio').first();
    await expect(videoEmbed).toBeAttached();
  });
});

// ── Error resilience ─────────────────────────────────────────────────────────────

test.describe('Embed — error resilience', () => {
  test('posts with embeds do not produce first-party console errors', async ({ page }) => {
    const consoleErrors: string[] = [];
    page.on('console', msg => {
      if (msg.type() === 'error') {
        const text = msg.text();
        const isThirdParty = [
          'platform.twitter.com', 'instagram.com', 'tiktok.com',
          'assets.tumblr.com', 'open.spotify.com', 'youtube.com',
        ].some(d => text.includes(d))
          // Chrome logs "Permissions policy violation: compute-pressure is not allowed in this
          // document." It names no domain, so the list above does not match it. Seen on
          // /posts/binary-jazz, which embeds YouTube and other third-party content.
          || text.startsWith('Permissions policy violation');
        if (!isThirdParty) consoleErrors.push(text);
      }
    });

    await page.goto('/posts/binary-jazz', { waitUntil: 'domcontentloaded' });
    await page.waitForLoadState('load');
    expect(consoleErrors).toHaveLength(0);
  });

  test('embed iframes do not return 4xx errors', async ({ page }) => {
    const failedIframes: string[] = [];
    page.on('response', response => {
      const url = response.url();
      if (url.includes('/embed') && response.status() >= 400 && response.status() < 500) {
        failedIframes.push(`${response.status()} ${url}`);
      }
    });

    await page.goto('/posts/binary-jazz', { waitUntil: 'domcontentloaded' });
    // 'load', not 'domcontentloaded': this test observes subresource responses, so it
    // must not assert before they have been made. At DCL the listener has seen 0 of the
    // ~55 /embed responses, which would make the assertion vacuously true.
    await page.waitForLoadState('load');
    expect(failedIframes).toHaveLength(0);
  });

  test('Spotify post renders without console errors', async ({ page }) => {
    const consoleErrors: string[] = [];
    page.on('console', msg => {
      if (msg.type() === 'error') {
        const text = msg.text();
        const isThirdParty = ['open.spotify.com', 'spotify.com'].some(d => text.includes(d))
          // Chrome's "Permissions policy violation: …" messages for embedded iframes name no
          // domain, so the list above does not match them. Same rule as the SoundCloud test
          // and the error-resilience test above.
          || text.startsWith('Permissions policy violation');
        if (!isThirdParty) consoleErrors.push(text);
      }
    });

    await page.goto('/posts/gene', { waitUntil: 'domcontentloaded' });
    await page.waitForLoadState('load');
    expect(consoleErrors).toHaveLength(0);
  });
});
