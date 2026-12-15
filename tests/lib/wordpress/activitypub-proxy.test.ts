import { describe, it, expect, vi } from 'vitest'
import { proxyActivityPub, type ActivityPubTarget } from '@/lib/wordpress/activitypub-proxy'

/**
 * The site's fediverse identity (@jazzsequence@jazzsequence.com) is made of URLs on the public
 * host: webfinger, the actor and its key, the inbox. Once that host serves this app they must
 * still answer, so this proxy fetches them from the WordPress backend. ActivityPub 9.x verifies a
 * signature against the host it was made out to and reads it from `X-Original-Host` when a proxy
 * rewrites `Host`. Like the uploads proxy it builds the upstream request from an allowlist,
 * because the backend's Cloudflare rejects any request carrying CF-Connecting-IP.
 */

const ORIGIN = 'https://app.jazzsequence.com'
const HOSTNAME = 'app.jazzsequence.com'
const ACTIVITY_ACCEPT = 'application/activity+json, application/ld+json; profile="https://www.w3.org/ns/activitystreams"'

type FetchMock = ReturnType<typeof vi.fn>

const upstreamOk = () =>
  new Response('{"ok":true}', { status: 200, headers: { 'content-type': 'application/activity+json' } })

async function run(
  target: ActivityPubTarget,
  opts: {
    url?: string
    method?: string
    headers?: Record<string, string>
    body?: BodyInit
    respond?: () => Response
    fetch?: FetchMock
  } = {},
) {
  const fetchImpl = opts.fetch ?? vi.fn(async () => (opts.respond ?? upstreamOk)())
  const request = new Request(opts.url ?? 'https://jazzsequence.com/x', {
    method: opts.method ?? 'GET',
    headers: { host: 'jazzsequence.com', ...(opts.headers ?? {}) },
    body: opts.body,
  })
  const response = await proxyActivityPub(request, target, {
    origin: ORIGIN,
    hostname: HOSTNAME,
    fetchImpl: fetchImpl as unknown as typeof fetch,
  })
  return { response, fetchImpl }
}

const upstreamUrl = (f: FetchMock) => String(f.mock.calls[0][0])
const upstreamInit = (f: FetchMock) => f.mock.calls[0][1] as RequestInit
const upstreamHeaders = (f: FetchMock) => new Headers(upstreamInit(f).headers)

describe('proxyActivityPub', () => {
  describe('which backend URL is fetched', () => {
    it('webfinger: only the resource and rel parameters are passed on', async () => {
      const { fetchImpl } = await run(
        { kind: 'webfinger' },
        {
          url: 'https://jazzsequence.com/.well-known/webfinger?resource=acct:jazzsequence@jazzsequence.com&rel=self&junk=1',
        },
      )
      const url = new URL(upstreamUrl(fetchImpl))
      expect(url.origin + url.pathname).toBe(`${ORIGIN}/.well-known/webfinger`)
      expect(url.searchParams.get('resource')).toBe('acct:jazzsequence@jazzsequence.com')
      expect(url.searchParams.get('rel')).toBe('self')
      expect(url.searchParams.has('junk')).toBe(false)
    })

    it('nodeinfo: the well-known document, with no query', async () => {
      const { fetchImpl } = await run({ kind: 'nodeinfo' }, { url: 'https://jazzsequence.com/.well-known/nodeinfo?x=1' })
      expect(upstreamUrl(fetchImpl)).toBe(`${ORIGIN}/.well-known/nodeinfo`)
    })

    it('rest: the same path under /wp-json/activitypub, with the paging parameters', async () => {
      const { fetchImpl } = await run(
        { kind: 'rest', segments: ['1.0', 'actors', '0', 'outbox'] },
        { url: 'https://jazzsequence.com/wp-json/activitypub/1.0/actors/0/outbox?page=1' },
      )
      expect(upstreamUrl(fetchImpl)).toBe(`${ORIGIN}/wp-json/activitypub/1.0/actors/0/outbox?page=1`)
    })

    it.each(['page', 'per_page', 'order', 'orderby', 'context', 'resource', 'url'])(
      'rest: passes %s on, because the ActivityPub endpoints read it',
      async (name) => {
        const { fetchImpl } = await run(
          { kind: 'rest', segments: ['1.0', 'actors', '0', 'followers'] },
          { url: `https://jazzsequence.com/wp-json/activitypub/1.0/actors/0/followers?${name}=x` },
        )
        expect(new URL(upstreamUrl(fetchImpl)).searchParams.get(name)).toBe('x')
      },
    )

    // WordPress takes `rest_route` from the query ahead of the route its /wp-json rewrite chose,
    // so forwarding it would let /wp-json/activitypub/anything?rest_route=/wp/v2/users reach any
    // REST route on the backend. Only the parameters ActivityPub reads are forwarded.
    it.each(['rest_route', '_method', '_envelope', '_embed', '_fields', '_wpnonce', 'junk'])(
      'rest: does not pass %s on',
      async (name) => {
        const { fetchImpl } = await run(
          { kind: 'rest', segments: ['1.0', 'actors', '0', 'outbox'] },
          { url: `https://jazzsequence.com/wp-json/activitypub/1.0/actors/0/outbox?page=1&${name}=/wp/v2/users` },
        )
        const url = new URL(upstreamUrl(fetchImpl))
        expect(url.searchParams.get('page')).toBe('1')
        expect(url.searchParams.has(name), name).toBe(false)
      },
    )

    it('rest: sends no query at all when nothing allowed was asked for', async () => {
      const { fetchImpl } = await run(
        { kind: 'rest', segments: ['1.0', 'actors', '0', 'outbox'] },
        { url: 'https://jazzsequence.com/wp-json/activitypub/1.0/actors/0/outbox?rest_route=/wp/v2/users' },
      )
      expect(upstreamUrl(fetchImpl)).toBe(`${ORIGIN}/wp-json/activitypub/1.0/actors/0/outbox`)
    })

    it('rest: percent-encodes each segment, so a segment cannot change the path', async () => {
      const { fetchImpl } = await run({ kind: 'rest', segments: ['1.0', 'a b#c?d'] })
      expect(upstreamUrl(fetchImpl)).toBe(`${ORIGIN}/wp-json/activitypub/1.0/a%20b%23c%3Fd`)
    })

    it('profile: /@name', async () => {
      const { fetchImpl } = await run({ kind: 'profile', name: 'jazzsequence' })
      expect(upstreamUrl(fetchImpl)).toBe(`${ORIGIN}/@jazzsequence`)
    })

    it('author: the actor id URL /?author=N, whatever else the query says', async () => {
      const { fetchImpl } = await run({ kind: 'author', id: '0' }, { url: 'https://jazzsequence.com/?author=0&x=1' })
      expect(upstreamUrl(fetchImpl)).toBe(`${ORIGIN}/?author=0`)
    })
  })

  describe('what is refused before the backend is called', () => {
    it.each<[string, ActivityPubTarget]>([
      ['no rest segments', { kind: 'rest', segments: [] }],
      ['an empty rest segment', { kind: 'rest', segments: ['1.0', ''] }],
      ['a dot-dot rest segment', { kind: 'rest', segments: ['1.0', '..', 'wp', 'v2', 'users'] }],
      ['a slash inside a segment', { kind: 'rest', segments: ['1.0/../../wp/v2'] }],
      ['a backslash inside a segment', { kind: 'rest', segments: ['1.0\\..'] }],
      ['a NUL inside a segment', { kind: 'rest', segments: ['1.0\0'] }],
      ['an empty profile name', { kind: 'profile', name: '' }],
      ['a profile name with a slash', { kind: 'profile', name: 'a/b' }],
      ['a dot-dot profile name', { kind: 'profile', name: '..' }],
      ['a non-numeric author id', { kind: 'author', id: '0&x=1' }],
      ['an empty author id', { kind: 'author', id: '' }],
    ])('answers 404 for %s', async (_label, target) => {
      const { response, fetchImpl } = await run(target)
      expect(response.status).toBe(404)
      expect(fetchImpl).not.toHaveBeenCalled()
    })

    it('answers 404 on the backend host itself, so it cannot call itself', async () => {
      const { response, fetchImpl } = await run(
        { kind: 'nodeinfo' },
        { headers: { host: 'app.jazzsequence.com' } },
      )
      expect(response.status).toBe(404)
      expect(fetchImpl).not.toHaveBeenCalled()
    })

    it.each(['PUT', 'DELETE', 'PATCH'])('answers 405 for %s', async (method) => {
      const { response, fetchImpl } = await run({ kind: 'rest', segments: ['1.0', 'inbox'] }, { method })
      expect(response.status).toBe(405)
      expect(fetchImpl).not.toHaveBeenCalled()
    })

    it.each<ActivityPubTarget>([
      { kind: 'webfinger' },
      { kind: 'nodeinfo' },
      { kind: 'profile', name: 'jazzsequence' },
      { kind: 'author', id: '0' },
    ])('answers 405 for a POST to $kind, which only the REST inbox takes', async (target) => {
      const { response, fetchImpl } = await run(target, { method: 'POST', body: '{}' })
      expect(response.status).toBe(405)
      expect(fetchImpl).not.toHaveBeenCalled()
    })
  })

  describe('the headers sent to the backend', () => {
    const visitor = {
      accept: ACTIVITY_ACCEPT,
      'content-type': 'application/activity+json',
      date: 'Tue, 15 Dec 2026 20:00:00 GMT',
      digest: 'SHA-256=abc=',
      'content-digest': 'sha-256=:abc=:',
      signature: 'keyId="https://mastodon.social/users/x#main-key",headers="(request-target) host date digest",signature="..."',
      'signature-input': 'sig1=("@method" "@authority")',
      'user-agent': 'http.rb/5.1.1 (Mastodon/4.3; +https://mastodon.social/)',
      'collection-synchronization': 'collectionId="https://mastodon.social/users/x/followers"',
    }

    it.each(Object.keys(visitor))('forwards %s, which signature verification or negotiation needs', async (name) => {
      const { fetchImpl } = await run({ kind: 'rest', segments: ['1.0', 'inbox'] }, { headers: visitor })
      expect(upstreamHeaders(fetchImpl).get(name)).toBe(visitor[name as keyof typeof visitor])
    })

    it('does not forward cookies, credentials or the visitor address, and never the CF header', async () => {
      const { fetchImpl } = await run(
        { kind: 'rest', segments: ['1.0', 'inbox'] },
        {
          headers: {
            cookie: 'wordpress_logged_in_x=secret',
            authorization: 'Bearer secret',
            'x-wp-nonce': 'abc',
            'cf-connecting-ip': '203.0.113.9',
            'x-forwarded-for': '203.0.113.9',
            'x-forwarded-host': 'jazzsequence.com',
            forwarded: 'for=203.0.113.9',
          },
        },
      )
      const sent = [...upstreamHeaders(fetchImpl).keys()]
      for (const name of [
        'cookie',
        'authorization',
        'x-wp-nonce',
        'cf-connecting-ip',
        'x-forwarded-for',
        'x-forwarded-host',
        'forwarded',
      ]) {
        expect(sent, name).not.toContain(name)
      }
    })

    it('puts the visitor\'s Host in X-Original-Host, the host the signature was made out to', async () => {
      const { fetchImpl } = await run({ kind: 'rest', segments: ['1.0', 'inbox'] }, { headers: { host: 'jazzsequence.com' } })
      expect(upstreamHeaders(fetchImpl).get('x-original-host')).toBe('jazzsequence.com')
    })

    it('does not let the visitor supply X-Original-Host themselves', async () => {
      const { fetchImpl } = await run(
        { kind: 'rest', segments: ['1.0', 'inbox'] },
        { headers: { host: 'jazzsequence.com', 'x-original-host': 'attacker.example' } },
      )
      expect(upstreamHeaders(fetchImpl).get('x-original-host')).toBe('jazzsequence.com')
    })

    it('omits X-Original-Host when there is no Host header', async () => {
      const fetchImpl = vi.fn(async () => upstreamOk())
      const request = new Request('https://jazzsequence.com/x')
      await proxyActivityPub(request, { kind: 'nodeinfo' }, {
        origin: ORIGIN,
        hostname: HOSTNAME,
        fetchImpl: fetchImpl as unknown as typeof fetch,
      })
      expect(new Headers((fetchImpl.mock.calls[0][1] as RequestInit).headers).has('x-original-host')).toBe(false)
    })
  })

  describe('inbox POSTs', () => {
    const inbox: ActivityPubTarget = { kind: 'rest', segments: ['1.0', 'actors', '0', 'inbox'] }

    it.each([
      [['1.0', 'actors', '0', 'inbox']],
      [['1.0', 'inbox']],
    ])('accepts a POST to %j', async (segments) => {
      const { response, fetchImpl } = await run({ kind: 'rest', segments }, { method: 'POST', body: '{}' })
      expect(response.status).toBe(200)
      expect(upstreamInit(fetchImpl).method).toBe('POST')
    })

    it.each([
      [['1.0', 'actors', '0', 'followers']],
      [['1.0', 'actors', '0', 'outbox']],
      [['1.0', 'application']],
      [['1.0', 'inbox', 'extra']],
    ])('answers 405 to a POST to %j, which is not an inbox', async (segments) => {
      const { response, fetchImpl } = await run({ kind: 'rest', segments }, { method: 'POST', body: '{}' })
      expect(response.status).toBe(405)
      expect(response.headers.get('allow')).toBe('GET, HEAD')
      expect(fetchImpl).not.toHaveBeenCalled()
    })

    it('sends the body byte for byte, since the signature digest covers it', async () => {
      // Not valid UTF-8 on purpose: a body decoded to text and re-encoded would change.
      const bytes = new Uint8Array([0x7b, 0xff, 0xfe, 0x00, 0xc3, 0x28, 0x7d])
      const { fetchImpl } = await run(inbox, { method: 'POST', body: bytes })

      expect(upstreamInit(fetchImpl).method).toBe('POST')
      const sent = new Uint8Array(upstreamInit(fetchImpl).body as ArrayBuffer)
      expect([...sent]).toEqual([...bytes])
    })

    it('hands back the backend\'s answer, so a rejected signature reaches the sender', async () => {
      const { response } = await run(inbox, {
        method: 'POST',
        body: '{}',
        respond: () =>
          new Response('{"code":"activitypub_signature_verification"}', {
            status: 401,
            headers: { 'content-type': 'application/problem+json' },
          }),
      })
      expect(response.status).toBe(401)
      expect(await response.text()).toContain('activitypub_signature_verification')
    })

    it('answers 413 when the declared size is over the limit, without reading it', async () => {
      const { response, fetchImpl } = await run(inbox, {
        method: 'POST',
        body: '{}',
        headers: { 'content-length': String(2 * 1024 * 1024) },
      })
      expect(response.status).toBe(413)
      expect(fetchImpl).not.toHaveBeenCalled()
    })

    it('answers 413 when the body is over the limit whatever it declared', async () => {
      const { response, fetchImpl } = await run(inbox, {
        method: 'POST',
        body: new Uint8Array(1024 * 1024 + 1),
      })
      expect(response.status).toBe(413)
      expect(fetchImpl).not.toHaveBeenCalled()
    })

    it('does not send a body for a GET', async () => {
      const { fetchImpl } = await run({ kind: 'rest', segments: ['1.0', 'actors', '0', 'outbox'] })
      expect(upstreamInit(fetchImpl).body).toBeUndefined()
    })
  })

  describe('the response', () => {
    it('passes the status and body through', async () => {
      const { response } = await run({ kind: 'nodeinfo' })
      expect(response.status).toBe(200)
      expect(await response.text()).toBe('{"ok":true}')
    })

    it('keeps the type, validators, link and CORS headers, and drops everything else', async () => {
      const { response } = await run(
        { kind: 'webfinger' },
        {
          respond: () =>
            new Response('{}', {
              headers: {
                'content-type': 'application/jrd+json; charset=UTF-8',
                etag: '"abc"',
                link: '<https://jazzsequence.com/wp-json/>; rel="https://api.w.org/"',
                'access-control-allow-origin': '*',
                'set-cookie': 'wordpress_test_cookie=1',
                'x-powered-by': 'PHP/8.4',
                server: 'cloudflare',
              },
            }),
        },
      )
      expect(response.headers.get('content-type')).toBe('application/jrd+json; charset=UTF-8')
      expect(response.headers.get('etag')).toBe('"abc"')
      expect(response.headers.get('link')).toContain('api.w.org')
      expect(response.headers.get('access-control-allow-origin')).toBe('*')
      expect(response.headers.has('set-cookie')).toBe(false)
      expect(response.headers.has('x-powered-by')).toBe(false)
      expect(response.headers.has('server')).toBe(false)
    })

    it('marks the response nosniff', async () => {
      const { response } = await run({ kind: 'nodeinfo' })
      expect(response.headers.get('x-content-type-options')).toBe('nosniff')
    })

    it('is not cached unless the backend says how long', async () => {
      const { response } = await run({ kind: 'nodeinfo' })
      expect(response.headers.get('cache-control')).toBe('no-store')
    })

    it('keeps the backend\'s own cache policy when it has one', async () => {
      const { response } = await run(
        { kind: 'nodeinfo' },
        { respond: () => new Response('{}', { headers: { 'cache-control': 'max-age=300, public' } }) },
      )
      expect(response.headers.get('cache-control')).toBe('max-age=300, public')
    })

    it.each<ActivityPubTarget>([
      { kind: 'profile', name: 'jazzsequence' },
      { kind: 'author', id: '0' },
    ])('says the answer varies on Accept for $kind, whose URL also serves a web page', async (target) => {
      // Without it a cache could hand the actor JSON to a browser, or the page to a fediverse server.
      const { response } = await run(target, { respond: () => new Response('{}') })
      expect(response.headers.get('vary')?.toLowerCase()).toContain('accept')
    })

    it('does not duplicate Accept when the backend already says it', async () => {
      const { response } = await run(
        { kind: 'profile', name: 'jazzsequence' },
        { respond: () => new Response('{}', { headers: { vary: 'Accept' } }) },
      )
      expect(response.headers.get('vary')).toBe('Accept')
    })

    it('adds Accept to a Vary the backend already sent', async () => {
      const { response } = await run(
        { kind: 'author', id: '0' },
        { respond: () => new Response('{}', { headers: { vary: 'Origin' } }) },
      )
      expect(response.headers.get('vary')).toBe('Origin, Accept')
    })

    it('leaves Vary alone for URLs that only ever serve one thing', async () => {
      const { response } = await run({ kind: 'nodeinfo' }, { respond: () => new Response('{}') })
      expect(response.headers.has('vary')).toBe(false)
    })

    it('drops content-length and content-encoding for an encoded upstream, whose body fetch decoded', async () => {
      const { response } = await run(
        { kind: 'nodeinfo' },
        {
          respond: () =>
            new Response('{}', { headers: { 'content-encoding': 'gzip', 'content-length': '20' } }),
        },
      )
      expect(response.headers.has('content-encoding')).toBe(false)
      expect(response.headers.has('content-length')).toBe(false)
    })

    it('sends no body for HEAD', async () => {
      const { response, fetchImpl } = await run({ kind: 'nodeinfo' }, { method: 'HEAD' })
      expect(upstreamInit(fetchImpl).method).toBe('HEAD')
      expect(response.body).toBeNull()
    })

    it('answers 404 from the backend as 404', async () => {
      const { response } = await run(
        { kind: 'webfinger' },
        { respond: () => new Response('{"subject":null}', { status: 404, headers: { 'content-type': 'application/jrd+json' } }) },
      )
      expect(response.status).toBe(404)
    })
  })

  describe('when the backend misbehaves', () => {
    it.each([301, 302, 307, 308])('answers 502 for a %i, and does not pass its Location on', async (status) => {
      const { response } = await run(
        { kind: 'nodeinfo' },
        { respond: () => new Response(null, { status, headers: { location: 'https://evil.example/' } }) },
      )
      expect(response.status).toBe(502)
      expect(response.headers.get('location')).toBeNull()
    })

    it('answers 502 when the backend cannot be reached', async () => {
      const { response } = await run(
        { kind: 'nodeinfo' },
        {
          fetch: vi.fn(async () => {
            throw new TypeError('fetch failed')
          }),
        },
      )
      expect(response.status).toBe(502)
    })
  })
})
