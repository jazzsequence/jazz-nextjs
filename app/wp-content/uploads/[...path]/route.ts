import { proxyUpload } from '@/lib/wordpress/uploads-proxy'

/**
 * Serves /wp-content/uploads/* from the WordPress backend.
 *
 * Post content and stored featured-image URLs are absolute URLs on the public site host, which
 * this app now serves. See `proxyUpload` for why this is a handler and not a next.config rewrite,
 * and for what is and is not passed through. Only GET and HEAD are exported, so any other method
 * is answered 405 by Next.
 */

// Proxied media is fetched per request. Never let Next prerender or cache it as a page.
export const dynamic = 'force-dynamic'

type Context = { params: Promise<{ path: string[] }> }

export async function GET(request: Request, { params }: Context) {
  const { path } = await params
  return proxyUpload(request, path)
}

export async function HEAD(request: Request, { params }: Context) {
  const { path } = await params
  return proxyUpload(request, path)
}
