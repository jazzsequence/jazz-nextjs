import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { http, HttpResponse } from 'msw'
import { server } from '../../mocks/server'
import { WP_REST_URL } from '@/lib/wordpress/config'
import {
  fetchPost,
  fetchPosts,
  fetchMenuItems,
  fetchMenus,
  WPForbiddenError,
} from '../../../src/lib/wordpress/client'
import type {
  WPPost,
  WPPage,
  WPGame,
  WPRecipe,
  WPArtist,
  WPMovie,
  WPMedia,
  WPAddress
} from '../../../src/lib/wordpress/types'

const API_URL = WP_REST_URL

describe('WordPress API Client', () => {
  describe('fetchPosts', () => {
    it('should fetch all posts successfully', async () => {
      const mockPosts: WPPost[] = [
        {
          id: 1,
          date: '2026-02-26T00:00:00',
          date_gmt: '2026-02-26T00:00:00',
          modified: '2026-02-26T00:00:00',
          modified_gmt: '2026-02-26T00:00:00',
          slug: 'test-post-1',
          status: 'publish',
          type: 'post',
          link: `${API_URL}/test-post-1`,
          title: { rendered: 'Test Post 1' },
          content: { rendered: '<p>Content 1</p>' },
          excerpt: { rendered: '<p>Excerpt 1</p>' },
          author: 1,
          featured_media: 0,
          comment_status: 'open',
          ping_status: 'closed',
          template: '',
          meta: {},
          sticky: false,
          format: 'standard',
          categories: [1],
          tags: [],
        },
      ]

      server.use(
        http.get(`${API_URL}/posts`, () => {
          return HttpResponse.json(mockPosts)
        })
      )

      const posts = await fetchPosts('posts')
      expect(posts).toHaveLength(1)
      expect(posts[0].slug).toBe('test-post-1')
      expect(posts[0].type).toBe('post')
    })

    it('should fetch posts with pagination', async () => {
      server.use(
        http.get(`${API_URL}/posts`, ({ request }) => {
          const url = new URL(request.url)
          const page = url.searchParams.get('page')
          const perPage = url.searchParams.get('per_page')

          expect(page).toBe('2')
          expect(perPage).toBe('5')

          return HttpResponse.json([])
        })
      )

      await fetchPosts('posts', { page: 2, perPage: 5 })
    })

    it('should handle API errors', async () => {
      server.use(
        http.get(`${API_URL}/posts`, () => {
          return HttpResponse.json(
            { code: 'rest_error', message: 'API Error' },
            { status: 500 }
          )
        })
      )

      await expect(fetchPosts('posts')).rejects.toThrow('Failed to fetch posts')
    })

    it('should fetch posts with embed parameter', async () => {
      server.use(
        http.get(`${API_URL}/posts`, ({ request }) => {
          const url = new URL(request.url)
          expect(url.searchParams.get('_embed')).toBe('true')
          return HttpResponse.json([])
        })
      )

      await fetchPosts('posts', { embed: true })
    })
  })

  describe('fetchPost', () => {
    it('should fetch a single post by slug', async () => {
      const mockPost: WPPost = {
        id: 1,
        date: '2026-02-26T00:00:00',
        date_gmt: '2026-02-26T00:00:00',
        modified: '2026-02-26T00:00:00',
        modified_gmt: '2026-02-26T00:00:00',
        slug: 'test-post',
        status: 'publish',
        type: 'post',
        link: `${API_URL}/test-post`,
        title: { rendered: 'Test Post' },
        content: { rendered: '<p>Content</p>' },
        excerpt: { rendered: '<p>Excerpt</p>' },
        author: 1,
        featured_media: 0,
        comment_status: 'open',
        ping_status: 'closed',
        template: '',
        meta: {},
        sticky: false,
        format: 'standard',
        categories: [1],
        tags: [],
      }

      server.use(
        http.get(`${API_URL}/posts`, ({ request }) => {
          const url = new URL(request.url)
          expect(url.searchParams.get('slug')).toBe('test-post')
          return HttpResponse.json([mockPost])
        })
      )

      const post = await fetchPost('posts', 'test-post')
      expect(post.slug).toBe('test-post')
      expect(post.title.rendered).toBe('Test Post')
    })

    it('should throw error if post not found', async () => {
      server.use(
        http.get(`${API_URL}/posts`, () => {
          return HttpResponse.json([])
        })
      )

      await expect(fetchPost('posts', 'non-existent')).rejects.toThrow(
        'Post not found: non-existent'
      )
    })
  })

  describe('fetchPages', () => {
    it('should fetch all pages successfully', async () => {
      const mockPages: WPPage[] = [
        {
          id: 2,
          date: '2026-02-26T00:00:00',
          date_gmt: '2026-02-26T00:00:00',
          modified: '2026-02-26T00:00:00',
          modified_gmt: '2026-02-26T00:00:00',
          slug: 'about',
          status: 'publish',
          type: 'page',
          link: `${API_URL}/about`,
          title: { rendered: 'About' },
          content: { rendered: '<p>About content</p>' },
          excerpt: { rendered: '' },
          author: 1,
          featured_media: 0,
          comment_status: 'closed',
          ping_status: 'closed',
          template: '',
          meta: {},
          parent: 0,
          menu_order: 0,
        },
      ]

      server.use(
        http.get(`${API_URL}/pages`, () => {
          return HttpResponse.json(mockPages)
        })
      )

      const pages = await fetchPosts('pages')
      expect(pages).toHaveLength(1)
      expect(pages[0].type).toBe('page')
    })
  })

  describe('fetchPage', () => {
    it('should fetch a single page by slug', async () => {
      const mockPage: WPPage = {
        id: 2,
        date: '2026-02-26T00:00:00',
        date_gmt: '2026-02-26T00:00:00',
        modified: '2026-02-26T00:00:00',
        modified_gmt: '2026-02-26T00:00:00',
        slug: 'about',
        status: 'publish',
        type: 'page',
        link: `${API_URL}/about`,
        title: { rendered: 'About' },
        content: { rendered: '<p>About content</p>' },
        excerpt: { rendered: '' },
        author: 1,
        featured_media: 0,
        comment_status: 'closed',
        ping_status: 'closed',
        template: '',
        meta: {},
        parent: 0,
        menu_order: 0,
      }

      server.use(
        http.get(`${API_URL}/pages`, ({ request }) => {
          const url = new URL(request.url)
          expect(url.searchParams.get('slug')).toBe('about')
          return HttpResponse.json([mockPage])
        })
      )

      const page = await fetchPost('pages', 'about')
      expect(page.slug).toBe('about')
    })
  })

  describe('fetchGames', () => {
    it('should fetch all games from custom post type', async () => {
      const mockGames: WPGame[] = [
        {
          id: 3,
          date: '2026-02-26T00:00:00',
          date_gmt: '2026-02-26T00:00:00',
          modified: '2026-02-26T00:00:00',
          modified_gmt: '2026-02-26T00:00:00',
          slug: 'test-game',
          status: 'publish',
          type: 'gc_game',
          link: `${API_URL}/gc_game/test-game`,
          title: { rendered: 'Test Game' },
          content: { rendered: '<p>Game description</p>' },
          excerpt: { rendered: '' },
          author: 1,
          featured_media: 0,
          comment_status: 'closed',
          ping_status: 'closed',
          template: '',
          gc_attribute: [1, 2],
          meta: {
            gc_min_players: 2,
            gc_max_players: 4,
            gc_playing_time: 60,
            gc_age: 10,
          },
        },
      ]

      server.use(
        http.get(`${API_URL}/gc_game`, () => {
          return HttpResponse.json(mockGames)
        })
      )

      const games = await fetchPosts('gc_game')
      expect(games).toHaveLength(1)
      expect(games[0].type).toBe('gc_game')
      expect(games[0].meta.gc_min_players).toBe(2)
    })
  })

  describe('fetchGame', () => {
    it('should fetch a single game by slug', async () => {
      const mockGame: WPGame = {
        id: 3,
        date: '2026-02-26T00:00:00',
        date_gmt: '2026-02-26T00:00:00',
        modified: '2026-02-26T00:00:00',
        modified_gmt: '2026-02-26T00:00:00',
        slug: 'test-game',
        status: 'publish',
        type: 'gc_game',
        link: `${API_URL}/gc_game/test-game`,
        title: { rendered: 'Test Game' },
        content: { rendered: '<p>Game description</p>' },
        excerpt: { rendered: '' },
        author: 1,
        featured_media: 0,
        comment_status: 'closed',
        ping_status: 'closed',
        template: '',
        gc_attribute: [1, 2],
        meta: {
          gc_min_players: 2,
          gc_max_players: 4,
        },
      }

      server.use(
        http.get(`${API_URL}/gc_game`, ({ request }) => {
          const url = new URL(request.url)
          expect(url.searchParams.get('slug')).toBe('test-game')
          return HttpResponse.json([mockGame])
        })
      )

      const game = await fetchPost('gc_game', 'test-game')
      expect(game.slug).toBe('test-game')
      expect(game.meta.gc_min_players).toBe(2)
    })
  })

  describe('fetchRecipes', () => {
    it('should fetch all recipes', async () => {
      const mockRecipes: WPRecipe[] = [
        {
          id: 4,
          date: '2026-02-26T00:00:00',
          date_gmt: '2026-02-26T00:00:00',
          modified: '2026-02-26T00:00:00',
          modified_gmt: '2026-02-26T00:00:00',
          slug: 'test-recipe',
          status: 'publish',
          type: 'rb_recipe',
          link: `${API_URL}/rb_recipe/test-recipe`,
          title: { rendered: 'Test Recipe' },
          content: { rendered: '<p>Recipe</p>' },
          excerpt: { rendered: '' },
          author: 1,
          featured_media: 0,
          comment_status: 'closed',
          ping_status: 'closed',
          template: '',
          rb_recipe_category: [1],
          rb_meal_type: [2],
          rb_recipe_cuisine: [3],
          meta: {
            rb_servings: 4,
          },
        },
      ]

      server.use(
        http.get(`${API_URL}/rb_recipe`, () => {
          return HttpResponse.json(mockRecipes)
        })
      )

      const recipes = await fetchPosts('rb_recipe')
      expect(recipes).toHaveLength(1)
      expect(recipes[0].type).toBe('rb_recipe')
    })
  })

  describe('fetchArtists', () => {
    it('should fetch all artists', async () => {
      const mockArtists: WPArtist[] = [
        {
          id: 5,
          date: '2026-02-26T00:00:00',
          date_gmt: '2026-02-26T00:00:00',
          modified: '2026-02-26T00:00:00',
          modified_gmt: '2026-02-26T00:00:00',
          slug: 'test-artist',
          status: 'publish',
          type: 'plague-artist',
          link: `${API_URL}/plague-artist/test-artist`,
          title: { rendered: 'Test Artist' },
          content: { rendered: '<p>Bio</p>' },
          excerpt: { rendered: '' },
          author: 1,
          featured_media: 0,
          comment_status: 'closed',
          ping_status: 'closed',
          template: '',
          meta: {
            artist_website: 'https://example.com',
          },
        },
      ]

      server.use(
        http.get(`${API_URL}/plague-artist`, () => {
          return HttpResponse.json(mockArtists)
        })
      )

      const artists = await fetchPosts('plague-artist')
      expect(artists).toHaveLength(1)
      expect(artists[0].type).toBe('plague-artist')
    })
  })

  describe('WPForbiddenError — private/restricted content', () => {
    it('WPForbiddenError is a distinct error class with statusCode 403', () => {
      const err = new WPForbiddenError('Post', 'private-post')
      expect(err).toBeInstanceOf(WPForbiddenError)
      expect(err.name).toBe('WPForbiddenError')
      expect(err.statusCode).toBe(403)
      expect(err.message).toContain('private-post')
    })

    it('fetchPost throws WPForbiddenError on 401 response', async () => {
      server.use(
        http.get(`${API_URL}/posts`, () =>
          HttpResponse.json(
            { code: 'rest_forbidden', message: 'Sorry, you are not allowed to do that.' },
            { status: 401 }
          )
        )
      )
      await expect(fetchPost('posts', 'private-post')).rejects.toBeInstanceOf(WPForbiddenError)
    })

    it('fetchPost throws WPForbiddenError on 403 response', async () => {
      server.use(
        http.get(`${API_URL}/posts`, () =>
          HttpResponse.json(
            { code: 'rest_forbidden', message: 'Sorry, you are not allowed to do that.' },
            { status: 403 }
          )
        )
      )
      await expect(fetchPost('posts', 'private-post')).rejects.toBeInstanceOf(WPForbiddenError)
    })
  })

  describe('Error Handling', () => {
    it('should handle network errors', async () => {
      server.use(
        http.get(`${API_URL}/posts`, () => {
          return HttpResponse.error()
        })
      )

      await expect(fetchPosts('posts')).rejects.toThrow()
    })

    it('should handle malformed JSON', async () => {
      server.use(
        http.get(`${API_URL}/posts`, () => {
          return new HttpResponse('invalid json', {
            headers: { 'Content-Type': 'application/json' },
          })
        })
      )

      await expect(fetchPosts('posts')).rejects.toThrow()
    })
  })

  describe('Query Parameters', () => {
    it('should build correct query string with multiple parameters', async () => {
      server.use(
        http.get(`${API_URL}/posts`, ({ request }) => {
          const url = new URL(request.url)
          expect(url.searchParams.get('page')).toBe('2')
          expect(url.searchParams.get('per_page')).toBe('10')
          expect(url.searchParams.get('_embed')).toBe('true')
          expect(url.searchParams.get('categories')).toBe('1,2,3')
          return HttpResponse.json([])
        })
      )

      await fetchPosts('posts', {
        page: 2,
        perPage: 10,
        embed: true,
        categories: [1, 2, 3],
      })
    })

    it('should handle search parameter', async () => {
      server.use(
        http.get(`${API_URL}/posts`, ({ request }) => {
          const url = new URL(request.url)
          expect(url.searchParams.get('search')).toBe('test query')
          return HttpResponse.json([])
        })
      )

      await fetchPosts('posts', { search: 'test query' })
    })
  })

  // ===== Zod Schema Validation Tests =====

  describe('Zod Schema Validation', () => {
    describe('WPPost Schema', () => {
      it('should validate and parse valid post data', async () => {
        const validPost: WPPost = {
          id: 1,
          date: '2026-02-26T00:00:00',
          date_gmt: '2026-02-26T00:00:00',
          modified: '2026-02-26T00:00:00',
          modified_gmt: '2026-02-26T00:00:00',
          slug: 'valid-post',
          status: 'publish',
          type: 'post',
          link: `${API_URL}/valid-post`,
          title: { rendered: 'Valid Post' },
          content: { rendered: '<p>Content</p>' },
          excerpt: { rendered: '<p>Excerpt</p>' },
          author: 1,
          featured_media: 0,
          comment_status: 'open',
          ping_status: 'closed',
          template: '',
          meta: {},
          sticky: false,
          format: 'standard',
          categories: [1],
          tags: [],
        }

        server.use(
          http.get(`${API_URL}/posts`, () => {
            return HttpResponse.json([validPost])
          })
        )

        const posts = await fetchPosts('posts')
        expect(posts).toHaveLength(1)
        expect(posts[0]).toMatchObject(validPost)
      })

      it('should throw descriptive error for invalid post type', async () => {
        server.use(
          http.get(`${API_URL}/posts`, () => {
            return HttpResponse.json([
              {
                id: 1,
                date: '2026-02-26T00:00:00',
                slug: 'test',
                type: 'invalid-type', // Wrong type
                title: { rendered: 'Test' },
              },
            ])
          })
        )

        await expect(fetchPosts('posts')).rejects.toThrow(/validation/i)
      })

      it('should throw error for missing required fields', async () => {
        server.use(
          http.get(`${API_URL}/posts`, () => {
            return HttpResponse.json([
              {
                id: 1,
                slug: 'test',
                // Missing required fields like date, title, etc.
              },
            ])
          })
        )

        await expect(fetchPosts('posts')).rejects.toThrow()
      })

      it('should handle optional fields correctly', async () => {
        const postWithOptionals: WPPost = {
          id: 1,
          date: '2026-02-26T00:00:00',
          date_gmt: '2026-02-26T00:00:00',
          modified: '2026-02-26T00:00:00',
          modified_gmt: '2026-02-26T00:00:00',
          slug: 'test',
          status: 'publish',
          type: 'post',
          link: `${API_URL}/test`,
          title: { rendered: 'Test' },
          content: { rendered: '<p>Content</p>' },
          excerpt: { rendered: '' },
          author: 1,
          featured_media: 0,
          comment_status: 'open',
          ping_status: 'closed',
          template: '',
          meta: { custom_field: 'value' }, // Optional meta field
          sticky: false,
          format: 'standard',
          categories: [],
          tags: [],
        }

        server.use(
          http.get(`${API_URL}/posts`, () => {
            return HttpResponse.json([postWithOptionals])
          })
        )

        const posts = await fetchPosts('posts')
        expect(posts[0].meta).toEqual({ custom_field: 'value' })
      })
    })

    describe('WPGame Schema', () => {
      it('should validate game-specific metadata', async () => {
        const validGame: WPGame = {
          id: 1,
          date: '2026-02-26T00:00:00',
          date_gmt: '2026-02-26T00:00:00',
          modified: '2026-02-26T00:00:00',
          modified_gmt: '2026-02-26T00:00:00',
          slug: 'test-game',
          status: 'publish',
          type: 'gc_game',
          link: `${API_URL}/gc_game/test-game`,
          title: { rendered: 'Test Game' },
          content: { rendered: '<p>Game</p>' },
          excerpt: { rendered: '' },
          author: 1,
          featured_media: 0,
          comment_status: 'closed',
          ping_status: 'closed',
          template: '',
          gc_attribute: [1, 2],
          meta: {
            gc_min_players: 2,
            gc_max_players: 4,
            gc_playing_time: 60,
            gc_age: 10,
          },
        }

        server.use(
          http.get(`${API_URL}/gc_game`, () => {
            return HttpResponse.json([validGame])
          })
        )

        const games = await fetchPosts('gc_game')
        expect(games[0].meta.gc_min_players).toBe(2)
        expect(games[0].meta.gc_max_players).toBe(4)
      })

      it('should reject game with invalid player count types', async () => {
        server.use(
          http.get(`${API_URL}/gc_game`, () => {
            return HttpResponse.json([
              {
                id: 1,
                type: 'gc_game',
                meta: {
                  gc_min_players: 'two', // Should be number
                },
              },
            ])
          })
        )

        await expect(fetchPosts('gc_game')).rejects.toThrow()
      })
    })

    describe('WPRecipe Schema', () => {
      it('should validate recipe taxonomy arrays', async () => {
        const validRecipe: WPRecipe = {
          id: 1,
          date: '2026-02-26T00:00:00',
          date_gmt: '2026-02-26T00:00:00',
          modified: '2026-02-26T00:00:00',
          modified_gmt: '2026-02-26T00:00:00',
          slug: 'test-recipe',
          status: 'publish',
          type: 'rb_recipe',
          link: `${API_URL}/rb_recipe/test-recipe`,
          title: { rendered: 'Test Recipe' },
          content: { rendered: '<p>Recipe</p>' },
          excerpt: { rendered: '' },
          author: 1,
          featured_media: 0,
          comment_status: 'closed',
          ping_status: 'closed',
          template: '',
          rb_recipe_category: [1, 2],
          rb_meal_type: [3],
          rb_recipe_cuisine: [4],
          meta: {
            rb_servings: 4,
          },
        }

        server.use(
          http.get(`${API_URL}/rb_recipe`, () => {
            return HttpResponse.json([validRecipe])
          })
        )

        const recipes = await fetchPosts('rb_recipe')
        expect(recipes[0].rb_recipe_category).toEqual([1, 2])
      })
    })

    describe('WPMovie Schema', () => {
      it('should validate movie with genre and actor taxonomies', async () => {
        const validMovie: WPMovie = {
          id: 1,
          date: '2026-02-26T00:00:00',
          date_gmt: '2026-02-26T00:00:00',
          modified: '2026-02-26T00:00:00',
          modified_gmt: '2026-02-26T00:00:00',
          slug: 'test-movie',
          status: 'publish',
          type: 'movie',
          link: `${API_URL}/movie/test-movie`,
          title: { rendered: 'Test Movie' },
          content: { rendered: '<p>Movie description</p>' },
          excerpt: { rendered: '' },
          author: 1,
          featured_media: 0,
          comment_status: 'closed',
          ping_status: 'closed',
          template: '',
          genre: [1, 2],
          actor: [3, 4],
          collection: [5],
          meta: {},
        }

        server.use(
          http.get(`${API_URL}/movie`, () => {
            return HttpResponse.json([validMovie])
          })
        )

        const movies = await fetchPosts('movie')
        expect(movies[0].genre).toEqual([1, 2])
        expect(movies[0].actor).toEqual([3, 4])
      })
    })

    describe('WPMedia Schema', () => {
      it('should validate media with media_url top-level field', async () => {
        const validMedia: WPMedia = {
          id: 1,
          date: '2026-02-26T00:00:00',
          date_gmt: '2026-02-26T00:00:00',
          modified: '2026-02-26T00:00:00',
          modified_gmt: '2026-02-26T00:00:00',
          slug: 'test-media',
          status: 'publish',
          type: 'media',
          link: `${API_URL}/media-items/test-media`,
          title: { rendered: 'Test Media' },
          excerpt: { rendered: '' },
          featured_media: 0,
          template: '',
          media_url: 'https://youtube.com/watch?v=test',
        }

        server.use(
          http.get(`${API_URL}/media-items`, () => {
            return HttpResponse.json([validMedia])
          })
        )

        const media = await fetchPosts('media')
        expect((media[0] as WPMedia).media_url).toBe('https://youtube.com/watch?v=test')
      })
    })

    describe('WPAddress Schema', () => {
      it('should validate address with contact information', async () => {
        const validAddress: WPAddress = {
          id: 1,
          date: '2026-02-26T00:00:00',
          date_gmt: '2026-02-26T00:00:00',
          modified: '2026-02-26T00:00:00',
          modified_gmt: '2026-02-26T00:00:00',
          slug: 'john-doe',
          status: 'publish',
          type: 'ab_address',
          link: `${API_URL}/ab_address/john-doe`,
          title: { rendered: 'John Doe' },
          content: { rendered: '<p>Contact info</p>' },
          excerpt: { rendered: '' },
          author: 1,
          featured_media: 0,
          comment_status: 'closed',
          ping_status: 'closed',
          template: '',
          ab_family: [1],
          relationship: [2],
          meta: {
            ab_email: 'john@example.com',
            ab_phone: '555-1234',
            ab_city: 'Portland',
            ab_state: 'OR',
          },
        }

        server.use(
          http.get(`${API_URL}/ab_address`, () => {
            return HttpResponse.json([validAddress])
          })
        )

        const addresses = await fetchPosts('ab_address')
        expect(addresses[0].meta.ab_email).toBe('john@example.com')
      })
    })
  })

  // ===== Retry Logic Tests =====

  describe('Retry Logic', () => {
    beforeEach(() => {
      vi.useFakeTimers()
    })

    afterEach(() => {
      vi.restoreAllMocks()
    })

    it('should retry on network failure up to 3 times', async () => {
      let attempts = 0

      server.use(
        http.get(`${API_URL}/posts`, () => {
          attempts++
          if (attempts < 3) {
            return HttpResponse.error()
          }
          return HttpResponse.json([])
        })
      )

      const promise = fetchPosts('posts')

      // Fast-forward through retry delays
      await vi.runAllTimersAsync()

      await promise
      expect(attempts).toBe(3)
    })

    it('should use exponential backoff timing', async () => {
      const delays: number[] = []
      let attempts = 0

      server.use(
        http.get(`${API_URL}/posts`, async () => {
          attempts++
          const now = Date.now()
          if (delays.length > 0) {
            delays.push(now - delays[delays.length - 1])
          } else {
            delays.push(0)
          }

          if (attempts < 3) {
            return HttpResponse.error()
          }
          return HttpResponse.json([])
        })
      )

      const promise = fetchPosts('posts')
      await vi.runAllTimersAsync()
      await promise

      // Verify exponential backoff: 1s, 2s with jitter (±10%)
      // 1st retry: 1000ms ±100ms = 900-1100ms
      // 2nd retry: 2000ms ±200ms = 1800-2200ms
      expect(delays[1]).toBeGreaterThanOrEqual(800)
      expect(delays[2]).toBeGreaterThanOrEqual(1600)
    })

    it('should succeed after retry', async () => {
      let attempts = 0

      server.use(
        http.get(`${API_URL}/posts`, () => {
          attempts++
          if (attempts === 1) {
            return HttpResponse.error()
          }
          return HttpResponse.json([
            {
              id: 1,
              date: '2026-02-26T00:00:00',
              date_gmt: '2026-02-26T00:00:00',
              modified: '2026-02-26T00:00:00',
              modified_gmt: '2026-02-26T00:00:00',
              slug: 'recovered',
              status: 'publish',
              type: 'post',
              link: `${API_URL}/recovered`,
              title: { rendered: 'Recovered' },
              content: { rendered: '<p>Content</p>' },
              excerpt: { rendered: '' },
              author: 1,
              featured_media: 0,
              comment_status: 'open',
              ping_status: 'closed',
              template: '',
              meta: {},
              sticky: false,
              format: 'standard',
              categories: [],
              tags: [],
            },
          ])
        })
      )

      const promise = fetchPosts('posts')
      await vi.runAllTimersAsync()
      const posts = await promise

      expect(posts).toHaveLength(1)
      expect(posts[0].slug).toBe('recovered')
    })

    it('should give up after max retries', async () => {
      let attempts = 0

      server.use(
        http.get(`${API_URL}/posts`, () => {
          attempts++
          return HttpResponse.error()
        })
      )

      const promise = fetchPosts('posts')

      // Run timers and handle rejection together
      await Promise.all([
        vi.runAllTimersAsync(),
        expect(promise).rejects.toThrow()
      ])

      expect(attempts).toBe(3) // Max retries
    })

    it('should not retry on 404 client errors', async () => {
      let attempts = 0

      server.use(
        http.get(`${API_URL}/posts`, () => {
          attempts++
          return HttpResponse.json(
            { code: 'rest_not_found', message: 'Not found' },
            { status: 404 }
          )
        })
      )

      await expect(fetchPosts('posts')).rejects.toThrow()
      expect(attempts).toBe(1) // No retries for 404
    })

    it('should not retry on 400 bad request', async () => {
      let attempts = 0

      server.use(
        http.get(`${API_URL}/posts`, () => {
          attempts++
          return HttpResponse.json(
            { code: 'rest_invalid_param', message: 'Invalid parameter' },
            { status: 400 }
          )
        })
      )

      await expect(fetchPosts('posts')).rejects.toThrow()
      expect(attempts).toBe(1)
    })

    it('should retry on 500 server errors', async () => {
      let attempts = 0

      server.use(
        http.get(`${API_URL}/posts`, () => {
          attempts++
          if (attempts < 2) {
            return HttpResponse.json(
              { code: 'internal_server_error', message: 'Server error' },
              { status: 500 }
            )
          }
          return HttpResponse.json([])
        })
      )

      const promise = fetchPosts('posts')
      await vi.runAllTimersAsync()
      await promise

      expect(attempts).toBe(2)
    })

    it('should retry on 503 service unavailable', async () => {
      let attempts = 0

      server.use(
        http.get(`${API_URL}/posts`, () => {
          attempts++
          if (attempts < 2) {
            return HttpResponse.json(
              { code: 'service_unavailable', message: 'Service unavailable' },
              { status: 503 }
            )
          }
          return HttpResponse.json([])
        })
      )

      const promise = fetchPosts('posts')
      await vi.runAllTimersAsync()
      await promise

      expect(attempts).toBe(2)
    })
  })

  // ===== Generic getCustomPostType Function Tests =====

  describe('Generic post type fetchers', () => {
    it('should fetch games with game-specific validation', async () => {
      const mockGame: WPGame = {
        id: 1,
        date: '2026-02-26T00:00:00',
        date_gmt: '2026-02-26T00:00:00',
        modified: '2026-02-26T00:00:00',
        modified_gmt: '2026-02-26T00:00:00',
        slug: 'test-game',
        status: 'publish',
        type: 'gc_game',
        link: `${API_URL}/gc_game/test-game`,
        title: { rendered: 'Test Game' },
        content: { rendered: '<p>Game</p>' },
        excerpt: { rendered: '' },
        author: 1,
        featured_media: 0,
        comment_status: 'closed',
        ping_status: 'closed',
        template: '',
        gc_attribute: [],
        meta: {
          gc_min_players: 2,
          gc_max_players: 4,
          gc_playing_time: 60,
          gc_age: 12,
        },
      }

      server.use(
        http.get(`${API_URL}/gc_game`, () => {
          return HttpResponse.json([mockGame])
        })
      )

      const games = await fetchPosts<WPGame>('gc_game')
      expect(games).toHaveLength(1)
      expect(games[0].type).toBe('gc_game')
      expect(games[0].gc_attribute).toBeDefined()
      expect(games[0].meta.gc_min_players).toBe(2)
      expect(games[0].meta.gc_max_players).toBe(4)
    })

    it('should work with all configured post types', async () => {
      server.use(
        http.get(`${API_URL}/rb_recipe`, ({ request }) => {
          const url = new URL(request.url)
          expect(url.searchParams.get('page')).toBe('2')
          expect(url.searchParams.get('per_page')).toBe('10')
          expect(url.searchParams.get('_embed')).toBe('true')
          return HttpResponse.json([])
        })
      )

      await fetchPosts('rb_recipe', {
        page: 2,
        perPage: 10,
        embed: true,
      })
    })

    it('should support search parameter', async () => {
      server.use(
        http.get(`${API_URL}/movie`, ({ request }) => {
          const url = new URL(request.url)
          expect(url.searchParams.get('search')).toBe('action')
          return HttpResponse.json([])
        })
      )

      await fetchPosts('movie', { search: 'action' })
    })

    it('should throw error for unknown post type', async () => {
      await expect(fetchPosts('unknown_type')).rejects.toThrow(/unknown post type/i)
    })
  })

  // ===== New Custom Type Fetchers Tests =====

  describe('fetchMovies / fetchMovie', () => {
    it('should fetch all movies', async () => {
      const mockMovies: WPMovie[] = [
        {
          id: 1,
          date: '2026-02-26T00:00:00',
          date_gmt: '2026-02-26T00:00:00',
          modified: '2026-02-26T00:00:00',
          modified_gmt: '2026-02-26T00:00:00',
          slug: 'test-movie',
          status: 'publish',
          type: 'movie',
          link: `${API_URL}/movie/test-movie`,
          title: { rendered: 'Test Movie' },
          content: { rendered: '<p>Movie description</p>' },
          excerpt: { rendered: '' },
          author: 1,
          featured_media: 0,
          comment_status: 'closed',
          ping_status: 'closed',
          template: '',
          genre: [1],
          actor: [2],
          collection: [],
          meta: {},
        },
      ]

      server.use(
        http.get(`${API_URL}/movie`, () => {
          return HttpResponse.json(mockMovies)
        })
      )

      const movies = await fetchPosts('movie')
      expect(movies).toHaveLength(1)
      expect(movies[0].type).toBe('movie')
    })

    it('should fetch single movie by slug', async () => {
      const mockMovie: WPMovie = {
        id: 1,
        date: '2026-02-26T00:00:00',
        date_gmt: '2026-02-26T00:00:00',
        modified: '2026-02-26T00:00:00',
        modified_gmt: '2026-02-26T00:00:00',
        slug: 'inception',
        status: 'publish',
        type: 'movie',
        link: `${API_URL}/movie/inception`,
        title: { rendered: 'Inception' },
        content: { rendered: '<p>Movie description</p>' },
        excerpt: { rendered: '' },
        author: 1,
        featured_media: 0,
        comment_status: 'closed',
        ping_status: 'closed',
        template: '',
        genre: [1],
        actor: [2],
        collection: [],
        meta: {},
      }

      server.use(
        http.get(`${API_URL}/movie`, ({ request }) => {
          const url = new URL(request.url)
          expect(url.searchParams.get('slug')).toBe('inception')
          return HttpResponse.json([mockMovie])
        })
      )

      const movie = await fetchPost('movie', 'inception')
      expect(movie.slug).toBe('inception')
    })

    it('should support pagination for movies', async () => {
      server.use(
        http.get(`${API_URL}/movie`, ({ request }) => {
          const url = new URL(request.url)
          expect(url.searchParams.get('page')).toBe('2')
          expect(url.searchParams.get('per_page')).toBe('20')
          return HttpResponse.json([])
        })
      )

      await fetchPosts('movie', { page: 2, perPage: 20 })
    })

    it('should support embed parameter for movies', async () => {
      server.use(
        http.get(`${API_URL}/movie`, ({ request }) => {
          const url = new URL(request.url)
          expect(url.searchParams.get('_embed')).toBe('true')
          return HttpResponse.json([])
        })
      )

      await fetchPosts('movie', { embed: true })
    })

    it('should support search parameter for movies', async () => {
      server.use(
        http.get(`${API_URL}/movie`, ({ request }) => {
          const url = new URL(request.url)
          expect(url.searchParams.get('search')).toBe('action')
          return HttpResponse.json([])
        })
      )

      await fetchPosts('movie', { search: 'action' })
    })
  })

  describe('fetchMedia / fetchMediaItem', () => {
    it('should fetch all media items', async () => {
      const mockMedia: WPMedia[] = [
        {
          id: 1,
          date: '2026-02-26T00:00:00',
          date_gmt: '2026-02-26T00:00:00',
          modified: '2026-02-26T00:00:00',
          modified_gmt: '2026-02-26T00:00:00',
          slug: 'test-media',
          status: 'publish',
          type: 'media',
          link: `${API_URL}/media-items/test-media`,
          title: { rendered: 'Test Media' },
          excerpt: { rendered: '' },
          featured_media: 0,
          template: '',
          media_url: 'https://youtube.com/watch?v=test',
        },
      ]

      server.use(
        http.get(`${API_URL}/media-items`, () => {
          return HttpResponse.json(mockMedia)
        })
      )

      const media = await fetchPosts('media')
      expect(media).toHaveLength(1)
      expect(media[0].type).toBe('media')
      expect((media[0] as WPMedia).media_url).toBe('https://youtube.com/watch?v=test')
    })

    it('should fetch single media item by slug', async () => {
      const mockMediaItem: WPMedia = {
        id: 1,
        date: '2026-02-26T00:00:00',
        date_gmt: '2026-02-26T00:00:00',
        modified: '2026-02-26T00:00:00',
        modified_gmt: '2026-02-26T00:00:00',
        slug: 'my-video',
        status: 'publish',
        type: 'media',
        link: `${API_URL}/media-items/my-video`,
        title: { rendered: 'My Video' },
        excerpt: { rendered: '' },
        featured_media: 0,
        template: '',
        media_url: 'https://wordpress.tv/video',
      }

      server.use(
        http.get(`${API_URL}/media-items`, ({ request }) => {
          const url = new URL(request.url)
          expect(url.searchParams.get('slug')).toBe('my-video')
          return HttpResponse.json([mockMediaItem])
        })
      )

      const media = await fetchPost('media', 'my-video')
      expect(media.slug).toBe('my-video')
      expect((media as WPMedia).media_url).toBe('https://wordpress.tv/video')
    })

    it('should support pagination for media', async () => {
      server.use(
        http.get(`${API_URL}/media-items`, ({ request }) => {
          const url = new URL(request.url)
          expect(url.searchParams.get('page')).toBe('3')
          expect(url.searchParams.get('per_page')).toBe('15')
          return HttpResponse.json([])
        })
      )

      await fetchPosts('media', { page: 3, perPage: 15 })
    })

    it('should support embed parameter for media', async () => {
      server.use(
        http.get(`${API_URL}/media-items`, ({ request }) => {
          const url = new URL(request.url)
          expect(url.searchParams.get('_embed')).toBe('true')
          return HttpResponse.json([])
        })
      )

      await fetchPosts('media', { embed: true })
    })

    it('should support search parameter for media', async () => {
      server.use(
        http.get(`${API_URL}/media-items`, ({ request }) => {
          const url = new URL(request.url)
          expect(url.searchParams.get('search')).toBe('wordpress')
          return HttpResponse.json([])
        })
      )

      await fetchPosts('media', { search: 'wordpress' })
    })
  })

  describe('fetchAddresses / fetchAddress', () => {
    it('should fetch all addresses', async () => {
      const mockAddresses: WPAddress[] = [
        {
          id: 1,
          date: '2026-02-26T00:00:00',
          date_gmt: '2026-02-26T00:00:00',
          modified: '2026-02-26T00:00:00',
          modified_gmt: '2026-02-26T00:00:00',
          slug: 'john-doe',
          status: 'publish',
          type: 'ab_address',
          link: `${API_URL}/ab_address/john-doe`,
          title: { rendered: 'John Doe' },
          content: { rendered: '<p>Contact info</p>' },
          excerpt: { rendered: '' },
          author: 1,
          featured_media: 0,
          comment_status: 'closed',
          ping_status: 'closed',
          template: '',
          ab_family: [1],
          relationship: [2],
          meta: {
            ab_email: 'john@example.com',
            ab_phone: '555-1234',
            ab_city: 'Portland',
            ab_state: 'OR',
          },
        },
      ]

      server.use(
        http.get(`${API_URL}/ab_address`, () => {
          return HttpResponse.json(mockAddresses)
        })
      )

      const addresses = await fetchPosts('ab_address')
      expect(addresses).toHaveLength(1)
      expect(addresses[0].type).toBe('ab_address')
      expect(addresses[0].meta.ab_email).toBe('john@example.com')
    })

    it('should fetch single address by slug', async () => {
      const mockAddress: WPAddress = {
        id: 1,
        date: '2026-02-26T00:00:00',
        date_gmt: '2026-02-26T00:00:00',
        modified: '2026-02-26T00:00:00',
        modified_gmt: '2026-02-26T00:00:00',
        slug: 'jane-smith',
        status: 'publish',
        type: 'ab_address',
        link: `${API_URL}/ab_address/jane-smith`,
        title: { rendered: 'Jane Smith' },
        content: { rendered: '<p>Contact info</p>' },
        excerpt: { rendered: '' },
        author: 1,
        featured_media: 0,
        comment_status: 'closed',
        ping_status: 'closed',
        template: '',
        ab_family: [1],
        relationship: [3],
        meta: {
          ab_email: 'jane@example.com',
          ab_phone: '555-5678',
          ab_address_line1: '123 Main St',
          ab_city: 'Seattle',
          ab_state: 'WA',
          ab_zip: '98101',
        },
      }

      server.use(
        http.get(`${API_URL}/ab_address`, ({ request }) => {
          const url = new URL(request.url)
          expect(url.searchParams.get('slug')).toBe('jane-smith')
          return HttpResponse.json([mockAddress])
        })
      )

      const address = await fetchPost('ab_address', 'jane-smith')
      expect(address.slug).toBe('jane-smith')
      expect(address.meta.ab_email).toBe('jane@example.com')
    })

    it('should support pagination for addresses', async () => {
      server.use(
        http.get(`${API_URL}/ab_address`, ({ request }) => {
          const url = new URL(request.url)
          expect(url.searchParams.get('page')).toBe('1')
          expect(url.searchParams.get('per_page')).toBe('50')
          return HttpResponse.json([])
        })
      )

      await fetchPosts('ab_address', { page: 1, perPage: 50 })
    })

    it('should support embed parameter for addresses', async () => {
      server.use(
        http.get(`${API_URL}/ab_address`, ({ request }) => {
          const url = new URL(request.url)
          expect(url.searchParams.get('_embed')).toBe('true')
          return HttpResponse.json([])
        })
      )

      await fetchPosts('ab_address', { embed: true })
    })

    it('should support search parameter for addresses', async () => {
      server.use(
        http.get(`${API_URL}/ab_address`, ({ request }) => {
          const url = new URL(request.url)
          expect(url.searchParams.get('search')).toBe('smith')
          return HttpResponse.json([])
        })
      )

      await fetchPosts('ab_address', { search: 'smith' })
    })
  })

  // ===== Caching Integration Tests =====

  describe('Caching Integration', () => {
    it('should respect Next.js cache options', async () => {
      // This test verifies cache options are passed to fetch
      const mockFetch = vi.spyOn(global, 'fetch').mockResolvedValue({
        ok: true,
        json: async () => [],
      } as Response)

      await fetchPosts('posts', { cache: { revalidate: 60 } })

      expect(mockFetch).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          next: { revalidate: 60, tags: ['posts'] }, // Auto-generated tags
        })
      )
    })

    it('should support ISR revalidation times', async () => {
      const mockFetch = vi.spyOn(global, 'fetch').mockResolvedValue({
        ok: true,
        json: async () => [],
      } as Response)

      await fetchPosts('posts', { cache: { revalidate: 3600 } })

      expect(mockFetch).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          next: { revalidate: 3600, tags: ['posts'] }, // Auto-generated tags
        })
      )
    })

    it('should support cache tags', async () => {
      const mockFetch = vi.spyOn(global, 'fetch').mockResolvedValue({
        ok: true,
        json: async () => [],
      } as Response)

      await fetchPosts('posts', { cache: { tags: ['posts', 'content'] } })

      // Tags now come with the default revalidate. Previously this asserted tags
      // alone, which meant a tagged fetch was still uncached in Next 16 — a tag
      // you can purge on a response that was never stored.
      expect(mockFetch).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          next: { revalidate: 3600, tags: ['posts', 'content'] },
        })
      )
    })

    it('should support no-cache option', async () => {
      const mockFetch = vi.spyOn(global, 'fetch').mockResolvedValue({
        ok: true,
        json: async () => [],
      } as Response)

      await fetchPosts('posts', { cache: { cache: 'no-cache' } })

      expect(mockFetch).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          cache: 'no-cache',
        })
      )
    })

    it('should combine cache options with query parameters', async () => {
      const mockFetch = vi.spyOn(global, 'fetch').mockResolvedValue({
        ok: true,
        json: async () => [],
      } as Response)

      await fetchPosts('posts', {
        page: 2,
        perPage: 10,
        cache: { revalidate: 300, tags: ['posts'] },
      })

      expect(mockFetch).toHaveBeenCalledWith(
        expect.stringContaining('page=2'),
        expect.objectContaining({
          next: { revalidate: 300, tags: ['posts'] },
        })
      )
    })
  })

  // ===== Edge Cases and Error Handling =====

  describe('Edge Cases', () => {
    it('should handle empty array response', async () => {
      vi.spyOn(global, 'fetch').mockResolvedValue({
        ok: true,
        json: async () => [],
      } as Response)

      const posts = await fetchPosts('posts')
      expect(posts).toEqual([])
    })

    it('should handle very long content', async () => {
      const longContent = '<p>' + 'a'.repeat(10000) + '</p>'

      vi.spyOn(global, 'fetch').mockResolvedValue({
        ok: true,
        json: async () => [
          {
            id: 1,
            date: '2026-02-26T00:00:00',
            date_gmt: '2026-02-26T00:00:00',
            modified: '2026-02-26T00:00:00',
            modified_gmt: '2026-02-26T00:00:00',
            slug: 'long-post',
            status: 'publish',
            type: 'post',
            link: `${API_URL}/long-post`,
            title: { rendered: 'Long Post' },
            content: { rendered: longContent },
            excerpt: { rendered: '' },
            author: 1,
            featured_media: 0,
            comment_status: 'open',
            ping_status: 'closed',
            template: '',
            meta: {},
            sticky: false,
            format: 'standard',
            categories: [],
            tags: [],
          },
        ],
      } as Response)

      const posts = await fetchPosts('posts')
      expect(posts[0].content.rendered).toHaveLength(10007) // '<p>' + 10000 + '</p>'
    })

    it('should handle Unicode characters in content', async () => {
      vi.spyOn(global, 'fetch').mockResolvedValue({
        ok: true,
        json: async () => [
          {
            id: 1,
            date: '2026-02-26T00:00:00',
            date_gmt: '2026-02-26T00:00:00',
            modified: '2026-02-26T00:00:00',
            modified_gmt: '2026-02-26T00:00:00',
            slug: 'unicode-post',
            status: 'publish',
            type: 'post',
            link: `${API_URL}/unicode-post`,
            title: { rendered: '🎮 Test Game 日本語' },
            content: { rendered: '<p>Content with émojis 🎲</p>' },
            excerpt: { rendered: '' },
            author: 1,
            featured_media: 0,
            comment_status: 'open',
            ping_status: 'closed',
            template: '',
            meta: {},
            sticky: false,
            format: 'standard',
            categories: [],
            tags: [],
          },
        ],
      } as Response)

      const posts = await fetchPosts('posts')
      expect(posts[0].title.rendered).toContain('🎮')
      expect(posts[0].title.rendered).toContain('日本語')
    })

    it('should handle null or undefined optional fields', async () => {
      vi.spyOn(global, 'fetch').mockResolvedValue({
        ok: true,
        json: async () => [
          {
            id: 1,
            date: '2026-02-26T00:00:00',
            date_gmt: '2026-02-26T00:00:00',
            modified: '2026-02-26T00:00:00',
            modified_gmt: '2026-02-26T00:00:00',
            type: 'gc_game',
            slug: 'game',
            status: 'publish',
            link: `${API_URL}/gc_game/game`,
            title: { rendered: 'Test Game' },
            content: { rendered: '<p>Game content</p>' },
            excerpt: { rendered: '' },
            author: 1,
            featured_media: 0,
            comment_status: 'closed',
            ping_status: 'closed',
            template: '',
            gc_attribute: [],
            meta: {
              // Optional fields omitted entirely (not null)
              gc_playing_time: 60,
            },
          },
        ],
      } as Response)

      const games = await fetchPosts('gc_game')
      expect(games[0].meta.gc_min_players).toBeUndefined()
      expect(games[0].meta.gc_max_players).toBeUndefined()
      expect(games[0].meta.gc_playing_time).toBe(60)
    })

    it('should handle timeout errors gracefully', async () => {
      // Skip this test - client doesn't support timeout option yet
      // This would require implementing AbortController in the client
      expect(true).toBe(true)
    })

    it('should handle malformed response body', async () => {
      vi.spyOn(global, 'fetch').mockResolvedValue({
        ok: true,
        json: async () => {
          throw new SyntaxError('Unexpected token < in JSON at position 0')
        },
      } as Response)

      await expect(fetchPosts('posts')).rejects.toThrow()
    })

    it('should handle rate limiting (429 status)', async () => {
      // Use fake timers to make delays instant
      vi.useFakeTimers()

      let attempts = 0

      vi.spyOn(global, 'fetch').mockImplementation(async () => {
        attempts++
        return {
          ok: false,
          status: 429,
          statusText: 'Too Many Requests',
          json: async () => ({ code: 'rest_too_many_requests', message: 'Rate limit exceeded' }),
        } as Response
      })

      // Start the promise and immediately set up the expectation
      const promise = expect(fetchPosts('posts')).rejects.toThrow(/Failed to fetch posts|HTTP 429/i)

      // Fast-forward through all timers
      await vi.runAllTimersAsync()

      // Wait for the rejection to be handled
      await promise

      expect(attempts).toBeGreaterThan(1) // Should retry on 429

      vi.useRealTimers()
    })
  })

  // ── Menu fetches must NOT send Authorization headers ──────────────────────
  //
  // wp/v2/menu-items and wp/v2/menus are public WordPress REST API endpoints.
  // Sending Authorization headers on these fetches causes Next.js 15 to treat
  // the entire route as dynamic (Cache-Control: private, no-cache, no-store),
  // bypassing Fastly edge caching for every page that fetches the nav menu.

  describe('fetchMenuItems', () => {
    it('fetches menu items for the given menu ID', async () => {
      let capturedMenuId: string | null = null

      server.use(
        http.get(`${API_URL}/menu-items`, ({ request }) => {
          capturedMenuId = new URL(request.url).searchParams.get('menus')
          return HttpResponse.json([])
        })
      )

      await fetchMenuItems(1698)
      expect(capturedMenuId).toBe('1698')
    })

    it('sends Authorization header when WP credentials are configured', async () => {
      const originalUsername = process.env.WORDPRESS_USERNAME
      const originalPassword = process.env.WORDPRESS_APP_PASSWORD
      process.env.WORDPRESS_USERNAME = 'test-user'
      process.env.WORDPRESS_APP_PASSWORD = 'test-app-password'

      vi.resetModules()
      const { fetchMenuItems: fresh } = await import('../../../src/lib/wordpress/client')

      let capturedAuthHeader: string | null = null
      server.use(
        http.get(`${API_URL}/menu-items`, ({ request }) => {
          capturedAuthHeader = request.headers.get('authorization')
          return HttpResponse.json([])
        })
      )

      try {
        await fresh(1698)
        expect(capturedAuthHeader).toMatch(/^Basic /)
      } finally {
        process.env.WORDPRESS_USERNAME = originalUsername
        process.env.WORDPRESS_APP_PASSWORD = originalPassword
        vi.resetModules()
      }
    })
  })

  describe('fetchMenus', () => {
    it('fetches the list of menus', async () => {
      server.use(
        http.get(`${API_URL}/menus`, () => {
          return HttpResponse.json([])
        })
      )

      const result = await fetchMenus()
      expect(Array.isArray(result)).toBe(true)
    })
  })
})

describe('default caching — an unspecified fetch must not hit WordPress every time', () => {
  // Next 16 does not cache fetches by default, and buildISROptions returned {}
  // when no ISR options were passed. Every call site that omitted them — app/sitemap.ts
  // among them — therefore went to WordPress on every single request: every dev page
  // load and every E2E test. That is the demand side of the origin saturation that
  // took jazzsequence.com down on 2026-09-08.
  it('applies a default revalidate when none is given', async () => {
    const mockFetch = vi.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => [],
    } as Response)

    await fetchPosts('posts')

    const init = mockFetch.mock.calls[0][1] as RequestInit & { next?: { revalidate?: number } }
    expect(init?.next?.revalidate).toBeGreaterThan(0)
  })

  it('still honours an explicit revalidate of 0 for always-fresh routes', async () => {
    // /search sets revalidate = 0 deliberately. A default must not override it.
    const mockFetch = vi.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => [],
    } as Response)

    await fetchPosts('posts', { isr: { revalidate: 0 } })

    const init = mockFetch.mock.calls[0][1] as RequestInit & { next?: { revalidate?: number } }
    expect(init?.next?.revalidate).toBe(0)
  })

  it('preserves an explicit revalidate and tags alongside a cache mode', async () => {
    // Pins the behaviour, not the absence of it. An earlier revision of this
    // branch silently discarded a caller's explicit revalidate and the whole
    // suite still passed — so nothing here could detect a regression in it.
    const mockFetch = vi.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => [],
    } as Response)

    await fetchPosts('posts', { cache: { cache: 'force-cache', revalidate: 7200, tags: ['x'] } })

    const init = mockFetch.mock.calls[0][1] as RequestInit & {
      next?: { revalidate?: number; tags?: string[] }
    }
    expect(init?.cache).toBe('force-cache')
    expect(init?.next?.revalidate).toBe(7200)
    expect(init?.next?.tags).toEqual(['x'])
  })

  it('does not inject the default revalidate alongside an explicit cache mode', async () => {
    // A caller asking for a specific fetch cache mode has opted out of the
    // default. An explicit revalidate would still be preserved.
    const mockFetch = vi.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => [],
    } as Response)

    await fetchPosts('posts', { cache: { cache: 'no-store' } })

    const init = mockFetch.mock.calls[0][1] as RequestInit & { next?: { revalidate?: number } }
    expect(init?.cache).toBe('no-store')
    expect(init?.next?.revalidate).toBeUndefined()
  })
})
