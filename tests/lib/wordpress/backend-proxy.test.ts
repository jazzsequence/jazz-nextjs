import { describe, it, expect, vi } from 'vitest'
import {
  fetchBackend,
  hostOf,
  isSafeSegment,
  pickHeaders,
  refuse,
  relayResponse,
} from '@/lib/wordpress/backend-proxy'

/**
 * What the proxies that front the WordPress backend have in common. The backend sits behind its
 * own Cloudflare zone, which rejects any request carrying CF-Connecting-IP (added by Pantheon's
 * edge), so a request to it is built from an allowlist and never forwarded verbatim. These
 * helpers are the allowlist mechanics, the path and host checks, and the failure mapping.
 */

describe('refuse', () => {
  it('answers a plain, uncacheable text body', async () => {
    const response = refuse(404, 'Not found')
    expect(response.status).toBe(404)
    expect(await response.text()).toBe('Not found')
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(response.headers.get('content-type')).toMatch(/^text\/plain/)
  })
})

describe('isSafeSegment', () => {
  it.each(['a.jpg', 'my photo.jpg', '1.0', 'actors', '0'])('accepts %s', (segment) => {
    expect(isSafeSegment(segment)).toBe(true)
  })

  it.each(['', '.', '..', 'a/b', 'a\\b', 'a\0b'])('refuses %j', (segment) => {
    expect(isSafeSegment(segment)).toBe(false)
  })
})

describe('hostOf', () => {
  const host = (value: string) => hostOf(new Request('https://x.test/', { headers: { host: value } }))

  it('lowercases and drops the port and a trailing dot', () => {
    expect(host('JazzSequence.com:443')).toBe('jazzsequence.com')
    expect(host('jazzsequence.com.')).toBe('jazzsequence.com')
  })

  it('is empty when there is no Host header', () => {
    expect(hostOf(new Request('https://x.test/'))).toBe('')
  })
})

describe('pickHeaders', () => {
  it('copies only the named headers that are present', () => {
    const from = new Headers({ range: 'bytes=0-9', cookie: 'a=b', authorization: 'Bearer x' })
    const picked = pickHeaders(from, ['range', 'accept'])
    expect([...picked.keys()]).toEqual(['range'])
    expect(picked.get('range')).toBe('bytes=0-9')
  })
})

describe('fetchBackend', () => {
  const ok = () => new Response('x', { status: 200 })

  it('returns the upstream response, asking for no caching and no redirect following', async () => {
    const fetchImpl = vi.fn(async () => ok())
    const result = await fetchBackend(fetchImpl as unknown as typeof fetch, 'https://b.test/a', {
      method: 'GET',
    })
    expect('upstream' in result && result.upstream.status).toBe(200)
    const init = fetchImpl.mock.calls[0][1] as RequestInit
    expect(init.cache).toBe('no-store')
    expect(init.redirect).toBe('manual')
    expect(init.signal).toBeInstanceOf(AbortSignal)
  })

  it.each([301, 302, 307, 308])('treats a %i as a failure (502) and does not pass it on', async (status) => {
    const fetchImpl = vi.fn(
      async () => new Response(null, { status, headers: { location: 'https://evil.test/' } }),
    )
    const result = await fetchBackend(fetchImpl as unknown as typeof fetch, 'https://b.test/a', {})
    expect('failure' in result && result.failure.status).toBe(502)
    expect('failure' in result && result.failure.headers.get('location')).toBeNull()
  })

  it('lets a 304 through, since it answers a conditional request', async () => {
    const fetchImpl = vi.fn(async () => new Response(null, { status: 304 }))
    const result = await fetchBackend(fetchImpl as unknown as typeof fetch, 'https://b.test/a', {})
    expect('upstream' in result && result.upstream.status).toBe(304)
  })

  it('answers 502 when the backend cannot be reached', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new TypeError('fetch failed')
    })
    const result = await fetchBackend(fetchImpl as unknown as typeof fetch, 'https://b.test/a', {})
    expect('failure' in result && result.failure.status).toBe(502)
  })

  it('answers 504 when the backend does not start answering in time', async () => {
    vi.useFakeTimers()
    try {
      const fetchImpl = vi.fn(
        (_url: string, init: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            init.signal!.addEventListener('abort', () =>
              reject(new DOMException('The operation was aborted', 'AbortError')),
            )
          }),
      )
      const pending = fetchBackend(fetchImpl as unknown as typeof fetch, 'https://b.test/a', {})
      await vi.advanceTimersByTimeAsync(15_000)
      const result = await pending
      expect('failure' in result && result.failure.status).toBe(504)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('relayResponse', () => {
  it('keeps only the allowed response headers', () => {
    const upstream = new Response('x', {
      headers: { 'content-type': 'text/plain', 'set-cookie': 'a=b', 'x-powered-by': 'PHP' },
    })
    const out = relayResponse(upstream, { allow: ['content-type'], bodyless: false })
    expect(out.headers.get('content-type')).toBe('text/plain')
    expect(out.headers.has('set-cookie')).toBe(false)
    expect(out.headers.has('x-powered-by')).toBe(false)
  })

  it('drops content-length and content-encoding for an encoded upstream, whose body fetch already decoded', () => {
    const upstream = new Response('x', {
      headers: { 'content-encoding': 'gzip', 'content-length': '20', 'content-type': 'text/css' },
    })
    const out = relayResponse(upstream, {
      allow: ['content-type', 'content-length', 'content-encoding'],
      bodyless: false,
    })
    expect(out.headers.has('content-length')).toBe(false)
    expect(out.headers.has('content-encoding')).toBe(false)
    expect(out.headers.get('content-type')).toBe('text/css')
  })

  it.each([204, 205, 304])('sends no body for a %i, which may not carry one', async (status) => {
    const out = relayResponse(new Response(null, { status }), { allow: [], bodyless: false })
    expect(out.status).toBe(status)
    expect(out.body).toBeNull()
  })

  it('sends no body when the request was a HEAD', async () => {
    const out = relayResponse(new Response('body'), { allow: [], bodyless: true })
    expect(out.body).toBeNull()
  })

  it('streams the body otherwise', async () => {
    const out = relayResponse(new Response('body', { status: 200 }), { allow: [], bodyless: false })
    expect(await out.text()).toBe('body')
  })
})
