import { proxyActivityPub } from '@/lib/wordpress/activitypub-proxy'

/**
 * Webfinger: how a fediverse server turns @jazzsequence@jazzsequence.com into the actor URL. It
 * has to answer on the public host, so it is served from the WordPress backend. See
 * `proxyActivityPub` for why this is a handler and not a next.config rewrite. Only GET and HEAD
 * are exported, so any other method is answered 405 by Next.
 */

// Answered per request. Never let Next prerender or cache it as a page.
export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  return proxyActivityPub(request, { kind: 'webfinger' })
}

export async function HEAD(request: Request) {
  return proxyActivityPub(request, { kind: 'webfinger' })
}
