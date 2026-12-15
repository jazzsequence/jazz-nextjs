import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/wordpress/uploads-proxy', () => ({
  proxyUpload: vi.fn(async () => new Response('proxied', { status: 200 })),
}))

import { proxyUpload } from '@/lib/wordpress/uploads-proxy'
import * as route from '@/app/wp-content/uploads/[...path]/route'

/**
 * /wp-content/uploads/* is served from the WordPress backend by proxyUpload (see that module for
 * why it is not a next.config rewrite). The route only adapts Next's route-handler signature.
 */

const ctx = (path: string[]) => ({ params: Promise.resolve({ path }) })

beforeEach(() => {
  vi.mocked(proxyUpload).mockClear()
})

describe('/wp-content/uploads/[...path] route', () => {
  it('serves GET through proxyUpload with the path segments', async () => {
    const request = new Request('https://jazzsequence.com/wp-content/uploads/2010/06/a.jpg')
    const response = await route.GET(request, ctx(['2010', '06', 'a.jpg']))

    expect(proxyUpload).toHaveBeenCalledWith(request, ['2010', '06', 'a.jpg'])
    expect(await response.text()).toBe('proxied')
  })

  it('serves HEAD through proxyUpload too, so a link check does not need a body', async () => {
    const request = new Request('https://jazzsequence.com/wp-content/uploads/a.jpg', { method: 'HEAD' })
    await route.HEAD(request, ctx(['a.jpg']))

    expect(proxyUpload).toHaveBeenCalledWith(request, ['a.jpg'])
  })

  it('exports no other method, so POST and friends are answered 405 by Next', () => {
    const methods = ['POST', 'PUT', 'PATCH', 'DELETE'] as const
    for (const method of methods) {
      expect((route as Record<string, unknown>)[method]).toBeUndefined()
    }
  })

  it('is evaluated per request: media is proxied live, not prerendered at build time', () => {
    expect((route as Record<string, unknown>).dynamic).toBe('force-dynamic')
  })
})
