import { MetadataRoute } from 'next'
import { PUBLIC_SITE_ORIGIN } from '@/lib/wordpress/config'

export default function robots(): MetadataRoute.Robots {
  return {
    rules: { userAgent: '*', allow: '/', disallow: ['/api/', '/style-guide'] },
    sitemap: `${PUBLIC_SITE_ORIGIN}/sitemap.xml`,
  }
}
