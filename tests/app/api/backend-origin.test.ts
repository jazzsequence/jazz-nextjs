import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'

/**
 * The comments, contact and oembed routes call WordPress server-side. Each must build its URL
 * from the one WORDPRESS_BASE_URL, with the REST path fixed in code. The value is scheme-less
 * on purpose: that is the form it is expected to be set in, and the one that used to produce
 * an invalid URL, because these routes read WORDPRESS_API_URL as a literal URL prefix.
 *
 * The base URL is read when each module is evaluated, so every test stubs the env and
 * re-imports the route.
 */

const ORIGIN = 'https://app.example.com'

let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
  fetchMock = vi.fn(async () => new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } }))
  vi.stubGlobal('fetch', fetchMock)
  // Empty string, not undefined: stubEnv('X', '') is falsy to `||`/`??`-style checks in a way
  // a developer's shell cannot override, so a legacy variable cannot leak into the test.
  vi.stubEnv('WORDPRESS_BASE_URL', 'app.example.com')
  vi.stubEnv('WORDPRESS_API_URL', '')
  vi.stubEnv('WORDPRESS_USERNAME', 'test-user')
  vi.stubEnv('WORDPRESS_APP_PASSWORD', 'test-password')
  vi.resetModules()
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

function postRequest(body: unknown): Request {
  return new Request('http://localhost/api', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

const fetchedUrls = () => fetchMock.mock.calls.map(([input]) => String(input))

describe('API routes follow WORDPRESS_BASE_URL', () => {
  it('POST /api/comments submits the comment to the backend', async () => {
    const { POST } = await import('@/app/api/comments/route')
    await POST(
      postRequest({ post: 1, author_name: 'A', author_email: 'a@example.com', content: 'Hello' }) as never,
    )
    expect(fetchedUrls()).toContain(`${ORIGIN}/wp-json/wp/v2/comments`)
  })

  it('POST /api/contact submits the message to the backend contact endpoint', async () => {
    const { POST } = await import('@/app/api/contact/route')
    await POST(postRequest({ name: 'A', email: 'a@example.com', message: 'Hello' }) as never)
    expect(fetchedUrls()).toContain(`${ORIGIN}/wp-json/jazz-nextjs/v1/contact`)
  })

  it('GET /api/oembed looks internal /posts/ links up on the backend', async () => {
    const { GET } = await import('@/app/api/oembed/route')
    await GET(new Request('http://localhost/api/oembed?url=/posts/some-slug'))
    expect(fetchedUrls()[0]).toMatch(new RegExp(`^${ORIGIN}/wp-json/wp/v2/posts\\?slug=some-slug`))
  })
})
