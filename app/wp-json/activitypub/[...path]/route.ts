import { proxyActivityPub } from '@/lib/wordpress/activitypub-proxy'

/**
 * /wp-json/activitypub/*: the actor's inbox, outbox and collections. The actor document names
 * these URLs on the public host, and other servers have them stored, so they are served from the
 * WordPress backend. See `proxyActivityPub` for why this is a handler and not a next.config
 * rewrite, and for what is and is not passed through: only this namespace is reachable (the rest
 * of /wp-json is not), and only an inbox takes a POST. PUT, PATCH and DELETE are not exported, so
 * Next answers them 405.
 */

// Answered per request. Never let Next prerender or cache it as a page.
export const dynamic = 'force-dynamic'

type Context = { params: Promise<{ path: string[] }> }

async function handle(request: Request, { params }: Context) {
  const { path } = await params
  return proxyActivityPub(request, { kind: 'rest', segments: path })
}

export const GET = handle
export const HEAD = handle
export const POST = handle
