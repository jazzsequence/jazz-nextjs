import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/wordpress/activitypub-proxy', () => ({
  proxyActivityPub: vi.fn(async () => new Response('proxied', { status: 200 })),
}))

import { proxyActivityPub } from '@/lib/wordpress/activitypub-proxy'
import * as webfinger from '@/app/.well-known/webfinger/route'
import * as nodeinfo from '@/app/.well-known/nodeinfo/route'
import * as rest from '@/app/wp-json/activitypub/[...path]/route'
import * as profile from '@/app/activitypub/profile/[name]/route'
import * as author from '@/app/activitypub/author/[id]/route'

/**
 * The site's fediverse identity is made of URLs on the public host. These routes serve them from
 * the WordPress backend through proxyActivityPub (see that module for why it is a handler and not
 * a next.config rewrite, and for what is and is not passed through). Each route only says which
 * thing is being asked for and adapts Next's route-handler signature.
 */

const ctx = (path: string[]) => ({ params: Promise.resolve({ path }) })
const param = (params: Record<string, string>) => ({ params: Promise.resolve(params) })
const unexported = (route: object, methods: string[]) =>
  methods.filter((m) => (route as Record<string, unknown>)[m] !== undefined)

beforeEach(() => {
  vi.mocked(proxyActivityPub).mockClear()
})

describe('/.well-known/webfinger', () => {
  it('serves GET and HEAD as a webfinger lookup', async () => {
    const get = new Request('https://jazzsequence.com/.well-known/webfinger?resource=acct:a@b')
    const head = new Request(get, { method: 'HEAD' })

    expect(await (await webfinger.GET(get)).text()).toBe('proxied')
    await webfinger.HEAD(head)

    expect(proxyActivityPub).toHaveBeenNthCalledWith(1, get, { kind: 'webfinger' })
    expect(proxyActivityPub).toHaveBeenNthCalledWith(2, head, { kind: 'webfinger' })
  })

  it('exports no other method, so Next answers them 405', () => {
    expect(unexported(webfinger, ['POST', 'PUT', 'PATCH', 'DELETE'])).toEqual([])
  })

  it('is never prerendered or cached as a page', () => {
    expect(webfinger.dynamic).toBe('force-dynamic')
  })
})

describe('/.well-known/nodeinfo', () => {
  it('serves GET and HEAD as the nodeinfo document', async () => {
    const get = new Request('https://jazzsequence.com/.well-known/nodeinfo')
    const head = new Request(get, { method: 'HEAD' })

    await nodeinfo.GET(get)
    await nodeinfo.HEAD(head)

    expect(proxyActivityPub).toHaveBeenNthCalledWith(1, get, { kind: 'nodeinfo' })
    expect(proxyActivityPub).toHaveBeenNthCalledWith(2, head, { kind: 'nodeinfo' })
  })

  it('exports no other method, so Next answers them 405', () => {
    expect(unexported(nodeinfo, ['POST', 'PUT', 'PATCH', 'DELETE'])).toEqual([])
  })

  it('is never prerendered or cached as a page', () => {
    expect(nodeinfo.dynamic).toBe('force-dynamic')
  })
})

describe('/wp-json/activitypub/[...path]', () => {
  const segments = ['1.0', 'actors', '0', 'inbox']

  it.each(['GET', 'HEAD', 'POST'] as const)('serves %s with the path segments', async (method) => {
    const request = new Request('https://jazzsequence.com/wp-json/activitypub/1.0/actors/0/inbox', {
      method,
      body: method === 'POST' ? '{}' : undefined,
    })
    const response = await rest[method](request, ctx(segments))

    expect(proxyActivityPub).toHaveBeenCalledWith(request, { kind: 'rest', segments })
    expect(await response.text()).toBe('proxied')
  })

  it('exports no other method, so Next answers them 405', () => {
    expect(unexported(rest, ['PUT', 'PATCH', 'DELETE'])).toEqual([])
  })

  it('is never prerendered or cached as a page', () => {
    expect(rest.dynamic).toBe('force-dynamic')
  })
})

/**
 * /@name and /?author=N serve a web page to people and the actor document to fediverse servers.
 * next.config rewrites a request that asks for the actor document (by Accept) to these internal
 * routes, which hand it to the proxy. A browser never reaches them.
 */
describe('/activitypub/profile/[name]', () => {
  it.each(['GET', 'HEAD'] as const)('serves %s as the profile URL', async (method) => {
    const request = new Request('https://jazzsequence.com/activitypub/profile/jazzsequence', { method })
    const response = await profile[method](request, param({ name: 'jazzsequence' }))

    expect(proxyActivityPub).toHaveBeenCalledWith(request, { kind: 'profile', name: 'jazzsequence' })
    expect(await response.text()).toBe('proxied')
  })

  it('exports no other method, so Next answers them 405', () => {
    expect(unexported(profile, ['POST', 'PUT', 'PATCH', 'DELETE'])).toEqual([])
  })

  it('is never prerendered or cached as a page', () => {
    expect(profile.dynamic).toBe('force-dynamic')
  })
})

describe('/activitypub/author/[id]', () => {
  it.each(['GET', 'HEAD'] as const)('serves %s as the actor id URL', async (method) => {
    const request = new Request('https://jazzsequence.com/activitypub/author/0', { method })
    const response = await author[method](request, param({ id: '0' }))

    expect(proxyActivityPub).toHaveBeenCalledWith(request, { kind: 'author', id: '0' })
    expect(await response.text()).toBe('proxied')
  })

  it('exports no other method, so Next answers them 405', () => {
    expect(unexported(author, ['POST', 'PUT', 'PATCH', 'DELETE'])).toEqual([])
  })

  it('is never prerendered or cached as a page', () => {
    expect(author.dynamic).toBe('force-dynamic')
  })
})
