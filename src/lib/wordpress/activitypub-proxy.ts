/**
 * Serve the site's ActivityPub (fediverse) endpoints from the backend, on this app's own host.
 *
 * The identity (@jazzsequence@jazzsequence.com) is made of URLs on the public host: the webfinger
 * lookup, the actor and its signing key, the inbox and outbox. They are stored in other servers
 * and baked into the actor document, so they cannot move. Once the public host serves this app
 * they would 404, so the app fetches them from the backend. The URL the sender used does not change.
 *
 * Remote servers sign what they send, and the signature covers the `Host` they addressed.
 * ActivityPub 9.x verifies against the host it was made out to, and when a proxy rewrites `Host`
 * it reads the original from `X-Original-Host` (accepting it only if it is a host the site
 * answers on, which `home` already is). So the visitor's Host goes there, and a POST body is
 * forwarded byte for byte, because the signature digest covers it.
 *
 * Like the uploads proxy this is a handler, not a rewrite, and builds the upstream request from
 * an allowlist (see backend-proxy.ts). Only this federation surface is reachable: the rest of
 * /wp-json is not, and cookies and credentials are never forwarded.
 */

import { fetchBackend, hostOf, isSafeSegment, pickHeaders, refuse, relayResponse } from './backend-proxy'
import { WORDPRESS_HOSTNAME, WORDPRESS_ORIGIN } from './config'

/** What is being asked for. The caller says which; the path and query are built here. */
export type ActivityPubTarget =
  | { kind: 'webfinger' }
  | { kind: 'nodeinfo' }
  /** /wp-json/activitypub/<segments>: inbox, outbox, collections, nodeinfo documents. */
  | { kind: 'rest'; segments: string[] }
  /** /@name, the profile URL. Serves a web page to people, so it is negotiated on Accept. */
  | { kind: 'profile'; name: string }
  /** /?author=N, the actor id. Serves a web page to people, so it is negotiated on Accept. */
  | { kind: 'author'; id: string }

/**
 * What the sender needs the backend to see: how it wants the answer (accept), and everything the
 * signature is made of. Never cookies, credentials, or anything that identifies a visitor.
 */
const REQUEST_HEADERS = [
  'accept',
  'content-type',
  'date',
  'digest',
  'content-digest',
  'signature',
  'signature-input',
  'user-agent',
  'collection-synchronization',
]

/**
 * content-length and content-encoding are listed so relayResponse can drop them when the backend
 * compressed the body (fetch has already decoded it).
 */
const RESPONSE_HEADERS = [
  'content-type',
  'content-length',
  'content-encoding',
  'cache-control',
  'vary',
  'etag',
  'last-modified',
  'link',
  'retry-after',
  'access-control-allow-origin',
  'access-control-allow-methods',
  'access-control-allow-headers',
  'access-control-expose-headers',
]

/** Activities are small. Anything bigger is not one, and is not worth buffering. */
const MAX_BODY_BYTES = 1024 * 1024

export interface ActivityPubProxyOptions {
  /** Backend origin. Defaults to WORDPRESS_BASE_URL. */
  origin?: string
  /** Backend hostname, for the loop guard. Defaults to the host of WORDPRESS_BASE_URL. */
  hostname?: string
  fetchImpl?: typeof fetch
}

/** What a webfinger lookup is made of. */
const WEBFINGER_PARAMS = ['resource', 'rel']

/**
 * What the ActivityPub endpoints read: paging and ordering for collections, `context` for the
 * follower and following lists, and `resource` and `url` to name a post or comment.
 *
 * An allowlist, not the visitor's whole query, and this is a security boundary. WordPress takes
 * `rest_route` from the query ahead of the route its /wp-json rewrite chose, so forwarding it
 * would let /wp-json/activitypub/anything?rest_route=/wp/v2/users reach any REST route on the
 * backend. `_method`, `_envelope` and the other core parameters change how a request is handled
 * and are left out for the same reason.
 */
const REST_PARAMS = ['page', 'per_page', 'order', 'orderby', 'context', 'resource', 'url']

/** `?name=value` for the named parameters present on the request, or '' when there are none. */
function allowedQuery(request: Request, names: readonly string[]): string {
  const incoming = new URL(request.url).searchParams
  const query = new URLSearchParams()
  for (const name of names) {
    for (const value of incoming.getAll(name)) query.append(name, value)
  }
  const search = query.toString()
  return search ? `?${search}` : ''
}

/** The path and query on the backend, or null when the target is not something that exists. */
function backendPath(target: ActivityPubTarget, request: Request): string | null {
  switch (target.kind) {
    case 'webfinger':
      return `/.well-known/webfinger${allowedQuery(request, WEBFINGER_PARAMS)}`
    case 'nodeinfo':
      return '/.well-known/nodeinfo'
    case 'rest': {
      if (target.segments.length === 0 || !target.segments.every(isSafeSegment)) return null
      try {
        return `/wp-json/activitypub/${target.segments.map(encodeURIComponent).join('/')}${allowedQuery(request, REST_PARAMS)}`
      } catch {
        // encodeURIComponent throws on a lone surrogate; no such route can exist.
        return null
      }
    }
    case 'profile': {
      if (!isSafeSegment(target.name)) return null
      try {
        return `/@${encodeURIComponent(target.name)}`
      } catch {
        return null
      }
    }
    case 'author':
      return /^\d{1,10}$/.test(target.id) ? `/?author=${target.id}` : null
  }
}

/**
 * The body of a POST, or null when it is over the limit. Counted as it arrives, so a body that
 * does not declare its length cannot be buffered whole before being refused.
 */
async function readCapped(request: Request): Promise<Uint8Array | null> {
  if (!request.body) return new Uint8Array(0)
  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > MAX_BODY_BYTES) {
      await reader.cancel()
      return null
    }
    chunks.push(value)
  }
  const body = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    body.set(chunk, offset)
    offset += chunk.byteLength
  }
  return body
}

export async function proxyActivityPub(
  request: Request,
  target: ActivityPubTarget,
  options: ActivityPubProxyOptions = {},
): Promise<Response> {
  const origin = options.origin ?? WORDPRESS_ORIGIN
  const hostname = options.hostname ?? WORDPRESS_HOSTNAME
  const fetchImpl = options.fetchImpl ?? fetch

  // If this app is ever answering on the backend host itself, proxying would call itself.
  if (hostOf(request) === hostname) return refuse(404, 'Not found')

  // Only an inbox takes a POST (an actor's, or the shared one). Everything else is a read.
  const isInbox = target.kind === 'rest' && target.segments.at(-1) === 'inbox'
  const allowed = isInbox ? ['GET', 'HEAD', 'POST'] : ['GET', 'HEAD']
  if (!allowed.includes(request.method)) {
    const response = refuse(405, 'Method not allowed')
    response.headers.set('allow', allowed.join(', '))
    return response
  }

  const path = backendPath(target, request)
  if (path === null) return refuse(404, 'Not found')

  const headers = pickHeaders(request.headers, REQUEST_HEADERS)
  // The host the sender addressed. Set here from the request, never copied from a header the
  // visitor sent, so it can only name the host this request really arrived on.
  const visitorHost = request.headers.get('host')
  if (visitorHost) headers.set('x-original-host', visitorHost)

  let body: ArrayBuffer | undefined
  if (request.method === 'POST') {
    const declared = Number(request.headers.get('content-length'))
    if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) return refuse(413, 'Payload too large')
    const read = await readCapped(request)
    if (read === null) return refuse(413, 'Payload too large')
    if (read.byteLength > 0) body = read.buffer as ArrayBuffer
  }

  const result = await fetchBackend(fetchImpl, `${origin}${path}`, {
    method: request.method,
    headers,
    ...(body && { body }),
  })
  if ('failure' in result) return result.failure

  const response = relayResponse(result.upstream, {
    allow: RESPONSE_HEADERS,
    bodyless: request.method === 'HEAD',
  })

  // Federation answers are not cached unless the backend says how long.
  if (!response.headers.has('cache-control')) response.headers.set('cache-control', 'no-store')
  response.headers.set('x-content-type-options', 'nosniff')

  // /@name and /?author=N also serve a web page, so the same URL has two answers. Say so, or a
  // cache could hand the actor JSON to a browser, or the page to a fediverse server.
  if (target.kind === 'profile' || target.kind === 'author') {
    const vary = response.headers.get('vary')
    if (!/\baccept\b/i.test(vary ?? '')) response.headers.set('vary', vary ? `${vary}, Accept` : 'Accept')
  }

  return response
}
