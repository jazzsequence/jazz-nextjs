import { describe, it, expect, vi } from 'vitest'
import { proxyUpload } from '@/lib/wordpress/uploads-proxy'

/**
 * Existing post content and stored featured-image URLs point at the public site host
 * (https://jazzsequence.com/wp-content/uploads/...). Once that host serves this app, those URLs
 * are fetched from the WordPress backend by this proxy.
 *
 * It exists instead of a next.config rewrite because a rewrite forwards the visitor's request
 * headers verbatim. Pantheon's edge adds CF-Connecting-IP, and the backend's own Cloudflare
 * rejects any request that carries it ("DNS points to prohibited IP", HTTP 403). So the proxy
 * builds its upstream request from an allowlist instead.
 */

const ORIGIN = 'https://app.jazzsequence.com'
const HOSTNAME = 'app.jazzsequence.com'

type FetchMock = ReturnType<typeof vi.fn>

function makeFetch(response: () => Response = () => new Response('image-bytes', { status: 200 })): FetchMock {
  return vi.fn(async () => response())
}

async function run(
  segments: string[],
  opts: {
    url?: string
    method?: string
    headers?: Record<string, string>
    fetch?: FetchMock
  } = {},
) {
  const fetchImpl = opts.fetch ?? makeFetch()
  const request = new Request(opts.url ?? 'https://jazzsequence.com/wp-content/uploads/2010/06/a.jpg', {
    method: opts.method ?? 'GET',
    headers: { host: 'jazzsequence.com', ...(opts.headers ?? {}) },
  })
  const response = await proxyUpload(request, segments, {
    origin: ORIGIN,
    hostname: HOSTNAME,
    fetchImpl: fetchImpl as unknown as typeof fetch,
  })
  return { response, fetchImpl }
}

const upstreamUrl = (f: FetchMock) => String(f.mock.calls[0][0])
const upstreamInit = (f: FetchMock) => f.mock.calls[0][1] as RequestInit
const upstreamHeaders = (f: FetchMock) => new Headers(upstreamInit(f).headers)

describe('proxyUpload', () => {
  describe('the upstream request', () => {
    it('fetches the same path under /wp-content/uploads on the backend', async () => {
      const { response, fetchImpl } = await run(['2010', '06', 'empire-ave-mysql.jpg'])
      expect(upstreamUrl(fetchImpl)).toBe(`${ORIGIN}/wp-content/uploads/2010/06/empire-ave-mysql.jpg`)
      expect(response.status).toBe(200)
      expect(await response.text()).toBe('image-bytes')
    })

    it('percent-encodes each segment, so a filename cannot change the path', async () => {
      const { fetchImpl } = await run(['2020', 'my photo #1?.jpg'])
      expect(upstreamUrl(fetchImpl)).toBe(`${ORIGIN}/wp-content/uploads/2020/my%20photo%20%231%3F.jpg`)
    })

    it('drops the query string', async () => {
      const { fetchImpl } = await run(['a.jpg'], { url: 'https://jazzsequence.com/wp-content/uploads/a.jpg?x=1&y=2' })
      expect(upstreamUrl(fetchImpl)).toBe(`${ORIGIN}/wp-content/uploads/a.jpg`)
    })

    it('sends GET for a GET and HEAD for a HEAD', async () => {
      const get = await run(['a.jpg'])
      expect(upstreamInit(get.fetchImpl).method).toBe('GET')
      const head = await run(['a.jpg'], { method: 'HEAD' })
      expect(upstreamInit(head.fetchImpl).method).toBe('HEAD')
    })

    it('does not use the framework fetch cache, so large media is never buffered into it', async () => {
      const { fetchImpl } = await run(['a.jpg'])
      expect(upstreamInit(fetchImpl).cache).toBe('no-store')
    })

    it('does not follow backend redirects, so the backend cannot send a visitor elsewhere', async () => {
      const { fetchImpl } = await run(['a.jpg'])
      expect(upstreamInit(fetchImpl).redirect).toBe('manual')
    })
  })

  describe('request headers sent upstream', () => {
    it('does not forward CF-Connecting-IP, which the backend rejects', async () => {
      const { fetchImpl } = await run(['a.jpg'], { headers: { 'cf-connecting-ip': '203.0.113.9' } })
      expect(upstreamHeaders(fetchImpl).has('cf-connecting-ip')).toBe(false)
    })

    it('forwards nothing from the visitor except the allowlisted headers', async () => {
      const { fetchImpl } = await run(['a.jpg'], {
        headers: {
          'cf-connecting-ip': '203.0.113.9',
          'cf-ray': 'abc-LAX',
          'cf-visitor': '{"scheme":"https"}',
          cookie: 'wordpress_logged_in=secret',
          authorization: 'Bearer secret',
          'x-forwarded-for': '203.0.113.9',
          'x-forwarded-host': 'jazzsequence.com',
          'x-pantheon-edge': '1',
          'user-agent': 'Mozilla/5.0 visitor',
          referer: 'https://jazzsequence.com/some-post/',
          range: 'bytes=0-99',
          'if-range': '"abc"',
          'if-none-match': '"abc"',
          'if-modified-since': 'Tue, 05 Jan 2021 18:23:48 GMT',
          accept: 'image/avif,image/webp,*/*',
        },
      })
      const sent = [...upstreamHeaders(fetchImpl).keys()].sort()
      expect(sent).toEqual(['if-modified-since', 'if-none-match', 'if-range', 'range'])
    })

    it('does not forward Accept: the backend sends no Vary, so a negotiated variant could be cached for everyone', async () => {
      const { fetchImpl } = await run(['a.jpg'], { headers: { accept: 'image/avif,image/webp,*/*' } })
      expect(upstreamHeaders(fetchImpl).has('accept')).toBe(false)
    })

    it('passes the allowlisted values through unchanged', async () => {
      const { fetchImpl } = await run(['a.jpg'], {
        headers: { range: 'bytes=0-99', 'if-none-match': '"abc"' },
      })
      const sent = upstreamHeaders(fetchImpl)
      expect(sent.get('range')).toBe('bytes=0-99')
      expect(sent.get('if-none-match')).toBe('"abc"')
    })
  })

  describe('what is served back', () => {
    const upstream = (init: ResponseInit & { body?: string | null }) => () =>
      new Response(init.body === undefined ? 'bytes' : init.body, init)

    it('passes the status through, including 404', async () => {
      const { response } = await run(['missing.jpg'], { fetch: makeFetch(upstream({ status: 404 })) })
      expect(response.status).toBe(404)
    })

    it('passes through a 206 partial response and its range headers', async () => {
      const { response } = await run(['a.mp3'], {
        fetch: makeFetch(
          upstream({ status: 206, headers: { 'content-range': 'bytes 0-9/100', 'accept-ranges': 'bytes' } }),
        ),
      })
      expect(response.status).toBe(206)
      expect(response.headers.get('content-range')).toBe('bytes 0-9/100')
      expect(response.headers.get('accept-ranges')).toBe('bytes')
    })

    it('passes through a 304 with no body', async () => {
      const { response } = await run(['a.jpg'], { fetch: makeFetch(upstream({ status: 304, body: null })) })
      expect(response.status).toBe(304)
      expect(response.body).toBeNull()
    })

    it('returns no body for HEAD', async () => {
      const { response } = await run(['a.jpg'], {
        method: 'HEAD',
        fetch: makeFetch(upstream({ status: 200, headers: { 'content-type': 'image/jpeg', 'content-length': '5' } })),
      })
      expect(response.status).toBe(200)
      expect(response.body).toBeNull()
      expect(response.headers.get('content-type')).toBe('image/jpeg')
    })

    it('keeps the backend cache and validator headers, so the CDN and browsers can cache', async () => {
      const headers = {
        'content-type': 'image/jpeg',
        'content-length': '5',
        'cache-control': 'public, max-age=604800',
        expires: 'Tue, 22 Dec 2026 16:13:28 GMT',
        etag: '"2b5f3"',
        'last-modified': 'Tue, 05 Jan 2021 18:23:48 GMT',
        'accept-ranges': 'bytes',
        'content-disposition': 'inline; filename="a.jpg"',
      }
      const { response } = await run(['a.jpg'], { fetch: makeFetch(upstream({ status: 200, headers })) })
      for (const [name, value] of Object.entries(headers)) {
        expect(response.headers.get(name)).toBe(value)
      }
    })

    it('marks the response nosniff, since uploads are user content served from the site origin', async () => {
      const { response } = await run(['a.jpg'], {
        fetch: makeFetch(upstream({ status: 200, headers: { 'content-type': 'image/jpeg' } })),
      })
      expect(response.headers.get('x-content-type-options')).toBe('nosniff')
    })

    it.each([301, 302, 307, 308])('answers 502 for a %i from the backend and does not pass its Location on', async (status) => {
      const { response } = await run(['a.jpg'], {
        fetch: makeFetch(upstream({ status, body: null, headers: { location: 'https://evil.example/x.jpg' } })),
      })
      expect(response.status).toBe(502)
      expect(response.headers.has('location')).toBe(false)
    })

    it('does not leak cookies or backend internals', async () => {
      const { response } = await run(['a.jpg'], {
        fetch: makeFetch(
          upstream({
            status: 200,
            headers: {
              'set-cookie': 'wp=1; Path=/',
              server: 'LiteSpeed',
              'x-litespeed-cache': 'hit',
              'cf-ray': 'abc',
              'x-powered-by': 'PHP/8.3',
            },
          }),
        ),
      })
      for (const name of ['set-cookie', 'server', 'x-litespeed-cache', 'cf-ray', 'x-powered-by']) {
        expect(response.headers.has(name)).toBe(false)
      }
    })

    it('drops content-length and content-encoding for an encoded upstream, since the body is decoded', async () => {
      const { response } = await run(['a.svg'], {
        fetch: makeFetch(
          upstream({
            status: 200,
            headers: { 'content-encoding': 'gzip', 'content-length': '20', 'content-type': 'image/svg+xml' },
          }),
        ),
      })
      expect(response.headers.has('content-encoding')).toBe(false)
      expect(response.headers.has('content-length')).toBe(false)
      expect(response.headers.get('content-type')).toBe('image/svg+xml')
    })
  })

  describe('paths that are refused without contacting the backend', () => {
    it.each([
      ['empty', []],
      ['parent segment', ['2010', '..', 'wp-config.php']],
      ['current-dir segment', ['.', 'a.jpg']],
      ['empty segment', ['2010', '', 'a.jpg']],
      ['embedded slash', ['2010/06', 'a.jpg']],
      ['backslash', ['2010', '..\\a.jpg']],
      ['null byte', ['a.jpg\0.php']],
      ['lone surrogate (encodeURIComponent would throw)', ['\uD800.jpg']],
    ])('404s on %s', async (_name, segments) => {
      const { response, fetchImpl } = await run(segments as string[])
      expect(response.status).toBe(404)
      expect(fetchImpl).not.toHaveBeenCalled()
    })
  })

  describe('loop guard', () => {
    it('404s when this app is answering on the backend host itself', async () => {
      const { response, fetchImpl } = await run(['a.jpg'], { headers: { host: HOSTNAME } })
      expect(response.status).toBe(404)
      expect(fetchImpl).not.toHaveBeenCalled()
    })

    it('ignores a trailing dot, which is the same DNS name', async () => {
      const { response, fetchImpl } = await run(['a.jpg'], { headers: { host: 'app.jazzsequence.com.' } })
      expect(response.status).toBe(404)
      expect(fetchImpl).not.toHaveBeenCalled()
    })

    it('ignores a port and case when comparing the host', async () => {
      const { response, fetchImpl } = await run(['a.jpg'], { headers: { host: 'APP.jazzsequence.com:8080' } })
      expect(response.status).toBe(404)
      expect(fetchImpl).not.toHaveBeenCalled()
    })
  })

  describe('when the backend cannot be reached', () => {
    it('answers 502 instead of throwing', async () => {
      const failing = vi.fn(async () => {
        throw new TypeError('fetch failed')
      })
      const { response } = await run(['a.jpg'], { fetch: failing })
      expect(response.status).toBe(502)
    })

    it('answers 504 when the backend does not respond in time', async () => {
      const aborted = vi.fn(async () => {
        throw new DOMException('The operation was aborted', 'AbortError')
      })
      const { response } = await run(['a.jpg'], { fetch: aborted })
      expect(response.status).toBe(504)
    })
  })
})
