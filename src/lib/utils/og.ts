import { PUBLIC_SITE_ORIGIN } from '@/lib/wordpress/config'

/**
 * Absolute URL for the site-wide OG card image fallback.
 *
 * Absolute so a social crawler never has to resolve it against anything. It is on the public
 * site, which serves this app's /opengraph-image route.
 */
export const OG_IMAGE_URL = `${PUBLIC_SITE_ORIGIN}/opengraph-image`
