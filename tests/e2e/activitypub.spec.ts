import { test, expect } from './fixtures'
import { botBypassHeaders } from './support/bot-bypass'

/**
 * The site's fediverse identity (@jazzsequence@jazzsequence.com) is made of URLs on the public
 * host, which serves this app once the apex moves. They are fetched from the real WordPress
 * backend through the ActivityPub proxy. Asserts what is on the wire.
 *
 * Uses Node fetch with the bot-bypass headers, like the other request specs. A request that
 * carries CF-Connecting-IP and a cookie is the case that matters: the backend's Cloudflare
 * rejects the former, and the proxy must never forward either.
 */
const token = process.env.BOT_BYPASS_TOKEN

const ACTIVITY = 'application/activity+json, application/ld+json; profile="https://www.w3.org/ns/activitystreams"'
const HANDLE = 'acct:jazzsequence@jazzsequence.com'

async function request(baseURL: string | undefined, path: string, init: RequestInit = {}) {
  const url = new URL(path, baseURL ?? 'http://localhost:3001')
  return fetch(url, {
    redirect: 'manual',
    ...init,
    headers: { ...botBypassHeaders(url.href, baseURL, token), ...(init.headers as Record<string, string>) },
  })
}

test.describe('ActivityPub through this app', () => {
  test.describe('webfinger and nodeinfo', () => {
    test('answers a webfinger lookup for the site handle', async ({ baseURL }) => {
      const response = await request(baseURL, `/.well-known/webfinger?resource=${HANDLE}`)

      expect(response.status).toBe(200)
      expect(response.headers.get('content-type')).toMatch(/application\/jrd\+json/)
      expect((await response.json()).subject).toBe(HANDLE)
    })

    test('answers 404 for an account that does not exist', async ({ baseURL }) => {
      const response = await request(baseURL, '/.well-known/webfinger?resource=acct:nobody-here@jazzsequence.com')

      expect(response.status).toBe(404)
    })

    test('still answers when the visitor request carries CF-Connecting-IP and a cookie', async ({ baseURL }) => {
      // The backend's Cloudflare answers 403 to CF-Connecting-IP. Nothing of the sort may reach it.
      const response = await request(baseURL, `/.well-known/webfinger?resource=${HANDLE}`, {
        headers: { 'cf-connecting-ip': '203.0.113.9', cookie: 'wordpress_logged_in_x=nope' },
      })

      expect(response.status).toBe(200)
    })

    test('serves the nodeinfo discovery document', async ({ baseURL }) => {
      const response = await request(baseURL, '/.well-known/nodeinfo')

      expect(response.status).toBe(200)
      expect((await response.json()).links.length).toBeGreaterThan(0)
    })

    test('is not given the year-long CDN cache headers', async ({ baseURL }) => {
      const response = await request(baseURL, `/.well-known/webfinger?resource=${HANDLE}`)

      expect(response.headers.get('surrogate-control')).toBeNull()
      expect(response.headers.get('cache-control') ?? '').not.toMatch(/s-maxage=31536000/)
    })
  })

  // The actor's own URLs are also web URLs: /@name is a profile link and /?author=0 is, to a
  // browser, the home page. Which one answers depends on the Accept header.
  test.describe('the actor at /@name and /?author=0', () => {
    for (const path of ['/@jazzsequence', '/?author=0']) {
      test(`${path} serves the actor to a fediverse server`, async ({ baseURL }) => {
        const response = await request(baseURL, path, { headers: { accept: ACTIVITY } })

        expect(response.status).toBe(200)
        expect(response.headers.get('content-type')).toMatch(/application\/(activity|ld)\+json/)
        const actor = await response.json()
        expect(actor.type).toBe('Person')
        expect(actor.preferredUsername).toBe('jazzsequence')
      })

      test(`${path} is never edge-cached`, async ({ baseURL }) => {
        // One URL answers JSON and HTML, so a year-long edge TTL would serve one to the other.
        const response = await request(baseURL, path, { headers: { accept: ACTIVITY } })

        expect(response.headers.get('surrogate-control') ?? '').not.toMatch(/max-age=31536000/)
        expect(response.headers.get('cache-control') ?? '').not.toMatch(/s-maxage=31536000/)
      })
    }

    test('/@jazzsequence sends a browser to the home page', async ({ baseURL }) => {
      const response = await request(baseURL, '/@jazzsequence', { headers: { accept: 'text/html' } })

      expect(response.status).toBe(307)
      expect(new URL(response.headers.get('location')!, 'http://x').pathname).toBe('/')
    })

    test('/?author=0 still serves the home page to a browser', async ({ baseURL }) => {
      const response = await request(baseURL, '/?author=0', { headers: { accept: 'text/html' } })

      expect(response.status).toBe(200)
      expect(response.headers.get('content-type')).toMatch(/text\/html/)
    })

    test('a non-numeric author is not rewritten, so it never reaches the backend path', async ({ baseURL }) => {
      const response = await request(baseURL, '/?author=abc', { headers: { accept: ACTIVITY } })

      expect(response.headers.get('content-type') ?? '').not.toMatch(/activity\+json/)
    })
  })

  test.describe('/wp-json/activitypub', () => {
    test('serves the actor outbox', async ({ baseURL }) => {
      const response = await request(baseURL, '/wp-json/activitypub/1.0/actors/0/outbox', {
        headers: { accept: ACTIVITY },
      })

      expect(response.status).toBe(200)
      expect(response.headers.get('content-type')).toMatch(/application\/activity\+json/)
      expect((await response.json()).type).toMatch(/Collection/)
    })

    test('does not expose the rest of wp-json', async ({ baseURL }) => {
      const response = await request(baseURL, '/wp-json/wp/v2/users')

      expect(response.status).toBe(404)
      expect(response.headers.get('content-type') ?? '').not.toMatch(/json/)
    })

    test('does not let ?rest_route= reach another route', async ({ baseURL }) => {
      // WordPress takes rest_route from the query ahead of the route it matched, so passing it on
      // would serve /wp/v2/types here. Without it this path is a plain 404.
      const response = await request(baseURL, '/wp-json/activitypub/1.0/nonexistent?rest_route=/wp/v2/types')

      expect(response.status).toBe(404)
    })

    test('delivers an inbox POST to the backend, which rejects an empty activity', async ({ baseURL }) => {
      // Not signed and not an activity, so the backend refuses it at parameter validation (400)
      // before anything is stored. Reaching that proves the route, the method and the body.
      const response = await request(baseURL, '/wp-json/activitypub/1.0/actors/0/inbox', {
        method: 'POST',
        headers: { 'content-type': 'application/activity+json' },
        body: '{}',
      })

      expect(response.status).toBe(400)
      expect((await response.json()).metadata.code).toBe('rest_missing_callback_param')
    })

    test('answers 405 to a POST anywhere but an inbox', async ({ baseURL }) => {
      const response = await request(baseURL, '/wp-json/activitypub/1.0/actors/0/outbox', {
        method: 'POST',
        body: '{}',
      })

      expect(response.status).toBe(405)
    })
  })
})
