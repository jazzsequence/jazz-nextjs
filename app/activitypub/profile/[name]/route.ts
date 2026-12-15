import { proxyActivityPub } from '@/lib/wordpress/activitypub-proxy'

/**
 * The actor document at the profile URL (/@name). That URL also serves a web page to people, so
 * it is not a route of its own: next.config rewrites a request that asks for the actor document
 * (by its Accept header) here, and sends a browser elsewhere. See `proxyActivityPub`. Only GET and
 * HEAD are exported, so any other method is answered 405 by Next.
 */

// Answered per request. Never let Next prerender or cache it as a page.
export const dynamic = 'force-dynamic'

type Context = { params: Promise<{ name: string }> }

async function handle(request: Request, { params }: Context) {
  const { name } = await params
  return proxyActivityPub(request, { kind: 'profile', name })
}

export const GET = handle
export const HEAD = handle
