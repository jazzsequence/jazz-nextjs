/**
 * Transform WordPress menu URLs to local routes
 *
 * Converts WordPress backend URLs to local paths while preserving external URLs.
 * "WordPress URLs" are those on the backend host (derived from WORDPRESS_BASE_URL, see
 * wordpress/config.ts) or on the public site host, which WordPress keeps writing after the
 * backend moves.
 *
 * Examples:
 * - https://jazzsequence.com/music/ → /music/
 * - https://jazzsequence.com → /
 * - https://github.com/user → https://github.com/user (unchanged)
 */

import { WORDPRESS_LINK_HOSTNAMES } from '@/lib/wordpress/config'

export function transformMenuUrl(url: string): string {
  // Handle empty or malformed URLs
  if (!url || typeof url !== 'string') {
    return url || '';
  }

  // Already a relative URL - keep as is
  if (url.startsWith('/')) {
    return url;
  }

  // Protocol-relative URL (//example.com) - keep as is
  if (url.startsWith('//')) {
    return url;
  }

  // Try to parse as URL
  try {
    const parsedUrl = new URL(url);

    // Convert WordPress backend URLs to local paths
    if (WORDPRESS_LINK_HOSTNAMES.includes(parsedUrl.hostname)) {
      const path = parsedUrl.pathname;
      const search = parsedUrl.search;
      const hash = parsedUrl.hash;
      return `${path}${search}${hash}`;
    }

    // External URL - return unchanged
    return url;
  } catch {
    // Not a valid URL - return as is
    return url;
  }
}
