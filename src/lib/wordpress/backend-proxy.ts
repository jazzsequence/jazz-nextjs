/**
 * What every proxy that fronts the WordPress backend has in common.
 *
 * Each proxy is a route handler and not a next.config rewrite on purpose: a rewrite forwards the
 * visitor's request headers verbatim, and Pantheon's edge adds CF-Connecting-IP. The backend sits
 * behind its own Cloudflare zone, which rejects any request carrying that header with a 403
 * ("DNS points to prohibited IP"). Building the upstream request from an allowlist avoids that,
 * and also stops visitor cookies and auth headers from reaching the backend.
 *
 * The allowlists themselves differ per proxy and live with it. What is here is the mechanics:
 * picking headers, the path and host checks, the failure mapping and relaying the response.
 */

/** Statuses a Response may not carry a body with. */
const NO_BODY_STATUSES = new Set([101, 204, 205, 304])

/** Time allowed for the backend to start answering. Streaming the body is not bounded by it. */
const UPSTREAM_TIMEOUT_MS = 15_000

/** A plain, uncacheable answer for a request that is refused or that failed upstream. */
export const refuse = (status: number, message: string) =>
  new Response(message, {
    status,
    headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
  })

/** A segment is safe when it is a plain name: no traversal, no separators, no NUL. */
export const isSafeSegment = (segment: string) =>
  segment !== '' && segment !== '.' && segment !== '..' && !/[/\\\0]/.test(segment)

/** Lowercased host without a port or trailing dot (`a.example.` is the same DNS name). */
export const hostOf = (request: Request) =>
  (request.headers.get('host') ?? '').toLowerCase().replace(/:\d+$/, '').replace(/\.$/, '')

/** The named headers that are present on `from`, and nothing else. */
export function pickHeaders(from: Headers, names: readonly string[]): Headers {
  const picked = new Headers()
  for (const name of names) {
    const value = from.get(name)
    if (value !== null) picked.set(name, value)
  }
  return picked
}

/**
 * Fetch from the backend. Not cached, and redirects are not followed: the backend serves these
 * resources directly, so a redirect is not something to act on, and following one could serve
 * content from another host. Any 3xx other than 304 is therefore a failure, and its Location is
 * not passed on.
 *
 * A failure comes back as a ready-to-send Response (502 when the backend cannot be reached or
 * redirects, 504 when it does not answer in time) instead of throwing.
 */
export async function fetchBackend(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit,
): Promise<{ upstream: Response } | { failure: Response }> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS)

  let upstream: Response
  try {
    upstream = await fetchImpl(url, {
      ...init,
      cache: 'no-store',
      redirect: 'manual',
      signal: controller.signal,
    })
  } catch (error) {
    return {
      failure:
        (error as { name?: string })?.name === 'AbortError'
          ? refuse(504, 'Gateway timeout')
          : refuse(502, 'Bad gateway'),
    }
  } finally {
    clearTimeout(timer)
  }

  if (upstream.status >= 300 && upstream.status < 400 && upstream.status !== 304) {
    return { failure: refuse(502, 'Bad gateway') }
  }
  return { upstream }
}

/**
 * Build the Response to send from the backend's. Only the allowed headers are kept. `bodyless`
 * is for a HEAD request; a status that cannot carry a body never gets one either way.
 */
export function relayResponse(
  upstream: Response,
  { allow, bodyless }: { allow: readonly string[]; bodyless: boolean },
): Response {
  const out = pickHeaders(upstream.headers, allow)

  // fetch() has already decoded a compressed body, so the upstream length and encoding no
  // longer describe what is being sent.
  if (upstream.headers.has('content-encoding')) {
    out.delete('content-length')
    out.delete('content-encoding')
  }

  const noBody = bodyless || NO_BODY_STATUSES.has(upstream.status)
  return new Response(noBody ? null : upstream.body, { status: upstream.status, headers: out })
}
