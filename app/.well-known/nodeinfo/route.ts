import { proxyActivityPub } from '@/lib/wordpress/activitypub-proxy'

/**
 * NodeInfo discovery: the document fediverse servers fetch to learn what software this is. It
 * lives on the public host, so it is served from the WordPress backend. See `proxyActivityPub`.
 * Only GET and HEAD are exported, so any other method is answered 405 by Next.
 */

// Answered per request. Never let Next prerender or cache it as a page.
export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  return proxyActivityPub(request, { kind: 'nodeinfo' })
}

export async function HEAD(request: Request) {
  return proxyActivityPub(request, { kind: 'nodeinfo' })
}
