import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { http, HttpResponse } from 'msw'
import { server } from '../../mocks/server'
import type { WPMenuItem } from '@/lib/wordpress/types'

/**
 * Navigation is a client component, and a non-NEXT_PUBLIC_ env var such as WORDPRESS_BASE_URL is
 * not inlined into the browser bundle. If the browser decided which menu links are local, it
 * would use the default backend host while the server used the configured one, and the two
 * could disagree about the same link (a hydration mismatch). So the server resolves menu URLs
 * once, when it fetches the menu, and the browser only ever sees finished paths.
 *
 * The backend is stubbed to app.example.com, a host that is neither the default nor the
 * public site.
 */

const item = (id: number, url: string): WPMenuItem =>
  ({
    id,
    title: { rendered: `Item ${id}` },
    url,
    attr_title: '',
    description: '',
    type: 'custom',
    type_label: 'Custom Link',
    object: 'custom',
    object_id: id,
    parent: 0,
    menu_order: id,
    target: '',
    classes: [],
    xfn: [],
    invalid: false,
    meta: {},
    menus: 1,
  }) as WPMenuItem

async function fetchMenuUrls(urls: string[]): Promise<string[]> {
  server.use(
    http.get('https://app.example.com/wp-json/wp/v2/menu-items', () =>
      HttpResponse.json(urls.map((url, i) => item(i + 1, url))),
    ),
  )
  const { fetchMenuItems } = await import('@/lib/wordpress/client')
  const items = await fetchMenuItems(1)
  return items.map((i) => i.url)
}

beforeEach(() => {
  vi.stubEnv('WORDPRESS_BASE_URL', 'app.example.com')
  vi.stubEnv('WORDPRESS_API_URL', '')
  vi.resetModules()
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('fetchMenuItems resolves menu URLs on the server', () => {
  it('turns a backend URL into a local path', async () => {
    expect(await fetchMenuUrls(['https://app.example.com/music/'])).toEqual(['/music/'])
  })

  it('turns a public site URL into a local path once the backend has moved', async () => {
    expect(await fetchMenuUrls(['https://jazzsequence.com/about/'])).toEqual(['/about/'])
  })

  it('keeps the query string and hash', async () => {
    expect(await fetchMenuUrls(['https://jazzsequence.com/games/?type=board#top'])).toEqual([
      '/games/?type=board#top',
    ])
  })

  it('leaves external URLs alone', async () => {
    expect(await fetchMenuUrls(['https://github.com/jazzsequence'])).toEqual([
      'https://github.com/jazzsequence',
    ])
  })
})
