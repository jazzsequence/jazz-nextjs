import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { render } from '@testing-library/react'

/**
 * Links to the WordPress backend are rewritten to local routes; links to anywhere else are
 * left alone. "The backend" is the host named by WORDPRESS_BASE_URL, in whatever form it is
 * set — including a bare hostname, which used to fail to parse and silently fall back to
 * jazzsequence.com.
 *
 * The hostname is resolved when each module is evaluated, so every test stubs the env and
 * re-imports the module under test.
 */

vi.mock('@/components/SocialScriptLoader', () => ({ default: () => null }))

beforeEach(() => {
  vi.stubEnv('WORDPRESS_BASE_URL', 'app.example.com')
  vi.stubEnv('WORDPRESS_API_URL', '')
  vi.resetModules()
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('transformMenuUrl follows WORDPRESS_BASE_URL', () => {
  it('turns a backend URL into a local path', async () => {
    const { transformMenuUrl } = await import('@/lib/url-transform')
    expect(transformMenuUrl('https://app.example.com/music/')).toBe('/music/')
  })

  // WordPress keeps writing links with the public site host (WP_HOME) after the backend moves.
  it('still turns a public site URL into a local path once the backend is somewhere else', async () => {
    const { transformMenuUrl } = await import('@/lib/url-transform')
    expect(transformMenuUrl('https://jazzsequence.com/music/')).toBe('/music/')
  })

  it('leaves other hosts alone', async () => {
    const { transformMenuUrl } = await import('@/lib/url-transform')
    expect(transformMenuUrl('https://github.com/jazzsequence')).toBe('https://github.com/jazzsequence')
  })
})

describe('PostContent link rewriting follows WORDPRESS_BASE_URL', () => {
  async function renderContent(html: string) {
    const { default: PostContent } = await import('@/components/PostContent')
    const post = {
      id: 1,
      type: 'post',
      title: { rendered: 'T' },
      excerpt: { rendered: '' },
      content: { rendered: html },
      date: '2024-01-15T10:30:00',
      slug: 't',
      categories: [],
      tags: [],
    }
    return render(<PostContent post={post as never} />)
  }

  it('rewrites a backend post link to a relative route', async () => {
    const { container } = await renderContent('<p>See <a href="https://app.example.com/some-post/">this post</a> too.</p>')
    expect(container.querySelector('a[href="/some-post/"]')).not.toBeNull()
  })

  it('keeps backend wp-content URLs absolute so images still load', async () => {
    const { container } = await renderContent(
      '<p><img src="https://app.example.com/wp-content/uploads/a.png" alt="a"></p>',
    )
    expect(container.querySelector('img')?.getAttribute('src')).toBe(
      'https://app.example.com/wp-content/uploads/a.png',
    )
  })

  it('still rewrites public site links once the backend is somewhere else', async () => {
    // Inline in a sentence: a paragraph holding only a link is turned into an embed card.
    const { container } = await renderContent('<p>See <a href="https://jazzsequence.com/some-post/">this post</a> too.</p>')
    expect(container.querySelector('a[href="/some-post/"]')).not.toBeNull()
  })

  it('does not rewrite links to other hosts', async () => {
    const { container } = await renderContent('<p>See <a href="https://example.org/some-post/">this post</a> too.</p>')
    expect(container.querySelector('a[href="https://example.org/some-post/"]')).not.toBeNull()
  })
})
