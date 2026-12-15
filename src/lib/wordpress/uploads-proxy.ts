/**
 * Serve WordPress media uploads from the backend, on this app's own host.
 *
 * Post content and stored featured-image URLs are absolute URLs on the public site host
 * (https://jazzsequence.com/wp-content/uploads/...). Once that host serves this app they would
 * 404, so the app fetches them from the backend. The URL the browser sees does not change.
 *
 * This is a handler and not a next.config rewrite on purpose: a rewrite forwards the visitor's
 * request headers verbatim, and Pantheon's edge adds CF-Connecting-IP. The backend sits behind
 * its own Cloudflare zone, which rejects any request carrying that header with a 403 ("DNS
 * points to prohibited IP"). Building the upstream request from an allowlist avoids that, and
 * also stops visitor cookies and auth headers from reaching the backend.
 *
 * Only /wp-content/uploads is served. Plugin and theme files are not media and are not exposed.
 */

import { WORDPRESS_HOSTNAME, WORDPRESS_ORIGIN } from './config'

/**
 * Request headers that say which part, or which version, of the file is wanted. Nothing
 * identifying the visitor. Accept is left out on purpose: the backend sends no Vary, so a
 * variant negotiated on it could be cached and served to everyone.
 */
const REQUEST_HEADERS = ['range', 'if-range', 'if-none-match', 'if-modified-since']

/** Response headers worth keeping: the type, the validators and the backend's cache policy. */
const RESPONSE_HEADERS = [
  'content-type',
  'content-length',
  'cache-control',
  'expires',
  'etag',
  'last-modified',
  'accept-ranges',
  'content-range',
  'content-disposition',
]

/** Statuses a Response may not carry a body with. */
const NO_BODY_STATUSES = new Set([101, 204, 205, 304])

/** Time allowed for the backend to start answering. Streaming the body is not bounded by it. */
const UPSTREAM_TIMEOUT_MS = 15_000

export interface UploadsProxyOptions {
  /** Backend origin. Defaults to WORDPRESS_BASE_URL. */
  origin?: string
  /** Backend hostname, for the loop guard. Defaults to the host of WORDPRESS_BASE_URL. */
  hostname?: string
  fetchImpl?: typeof fetch
}

const refuse = (status: number, message: string) =>
  new Response(message, {
    status,
    headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
  })

/** A segment is safe when it is a plain name: no traversal, no separators, no NUL. */
const isSafeSegment = (segment: string) =>
  segment !== '' && segment !== '.' && segment !== '..' && !/[/\\\0]/.test(segment)

/** Lowercased host without a port or trailing dot (`a.example.` is the same DNS name). */
const hostOf = (request: Request) =>
  (request.headers.get('host') ?? '').toLowerCase().replace(/:\d+$/, '').replace(/\.$/, '')

export async function proxyUpload(
  request: Request,
  segments: string[],
  options: UploadsProxyOptions = {},
): Promise<Response> {
  const origin = options.origin ?? WORDPRESS_ORIGIN
  const hostname = options.hostname ?? WORDPRESS_HOSTNAME
  const fetchImpl = options.fetchImpl ?? fetch

  // If this app is ever answering on the backend host itself, proxying would call itself.
  if (hostOf(request) === hostname) return refuse(404, 'Not found')

  if (segments.length === 0 || !segments.every(isSafeSegment)) return refuse(404, 'Not found')

  // The query string is dropped: uploads are addressed by path, and forwarding it would let a
  // visitor vary the backend request (and any cache key) at will.
  let upstreamUrl: string
  try {
    upstreamUrl = `${origin}/wp-content/uploads/${segments.map(encodeURIComponent).join('/')}`
  } catch {
    // encodeURIComponent throws on a lone surrogate; no such file can exist.
    return refuse(404, 'Not found')
  }

  const headers = new Headers()
  for (const name of REQUEST_HEADERS) {
    const value = request.headers.get(name)
    if (value !== null) headers.set(name, value)
  }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS)

  let upstream: Response
  try {
    upstream = await fetchImpl(upstreamUrl, {
      method: request.method === 'HEAD' ? 'HEAD' : 'GET',
      headers,
      cache: 'no-store',
      // Redirects are not followed: the backend serves these files directly, so a redirect is
      // not something to act on, and following one could serve content from another host.
      redirect: 'manual',
      signal: controller.signal,
    })
  } catch (error) {
    return (error as { name?: string })?.name === 'AbortError'
      ? refuse(504, 'Gateway timeout')
      : refuse(502, 'Bad gateway')
  } finally {
    clearTimeout(timer)
  }

  if (upstream.status >= 300 && upstream.status < 400 && upstream.status !== 304) {
    return refuse(502, 'Bad gateway')
  }

  const out = new Headers()
  for (const name of RESPONSE_HEADERS) {
    const value = upstream.headers.get(name)
    if (value !== null) out.set(name, value)
  }

  // fetch() has already decoded a compressed body, so the upstream length and encoding no
  // longer describe what is being sent.
  if (upstream.headers.has('content-encoding')) {
    out.delete('content-length')
    out.delete('content-encoding')
  }

  // Uploads are user content served from the site's own origin: do not let a browser guess a
  // different type than the one the backend declared.
  out.set('x-content-type-options', 'nosniff')

  const bodyless = request.method === 'HEAD' || NO_BODY_STATUSES.has(upstream.status)
  return new Response(bodyless ? null : upstream.body, { status: upstream.status, headers: out })
}
