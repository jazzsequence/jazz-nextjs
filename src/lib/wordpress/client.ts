/**
 * Enhanced WordPress REST API Client
 * Features: Retry logic, rate limiting, Zod validation, ISR caching
 */

import type { z } from 'zod'
import { WP_REST_URL, GC_REST_URL } from './config'
import { transformMenuUrl } from '../url-transform'
import {
  WPPostSchema,
  WPPostsSchema,
  WPPageSchema,
  WPPagesSchema,
  WPGameSchema,
  WPGamesSchema,
  WPRecipeSchema,
  WPRecipesSchema,
  WPMediaSchema,
  WPMediaItemsSchema,
  WPArtistSchema,
  WPArtistsSchema,
  WPMovieSchema,
  WPMoviesSchema,
  WPAddressSchema,
  WPAddressesSchema,
  WPMenusSchema,
  WPMenuItemsSchema,
  GCGamesSchema,
  WPTagsSchema,
  WPCategoriesSchema,
  WPSeriesListSchema,
  WPMediaTypesSchema,
} from './schemas'
import type {
  WPPost,
  WPPage,
  WPGame,
  WPRecipe,
  WPMedia,
  WPArtist,
  WPMovie,
  WPAddress,
  WPContent,
  WPMenu,
  WPMenuItem,
  WPAPIListResponse,
  GCGame,
  WPTag,
  WPCategory,
  WPSeries,
  WPMediaType,
} from './types'

// ===== Configuration =====

// The backend origin comes from WORDPRESS_BASE_URL alone; the REST paths are fixed in config.ts.
const API_BASE_URL = WP_REST_URL
const GC_API_BASE_URL = GC_REST_URL

const WORDPRESS_USERNAME = process.env.WORDPRESS_USERNAME
const WORDPRESS_APP_PASSWORD = process.env.WORDPRESS_APP_PASSWORD

/**
 * Generate authentication headers for WordPress REST API
 * Uses Application Password authentication if credentials are available
 */
function getAuthHeaders(): HeadersInit {
  if (WORDPRESS_USERNAME && WORDPRESS_APP_PASSWORD) {
    const credentials = `${WORDPRESS_USERNAME}:${WORDPRESS_APP_PASSWORD}`
    const encoded = Buffer.from(credentials).toString('base64')
    return {
      Authorization: `Basic ${encoded}`,
    }
  }
  return {}
}

// ===== Custom Error Classes =====

export class WPAPIError extends Error {
  constructor(
    message: string,
    public statusCode?: number,
    public endpoint?: string
  ) {
    super(message)
    this.name = 'WPAPIError'
  }
}

export class WPValidationError extends Error {
  constructor(
    message: string,
    public zodError: z.ZodError
  ) {
    super(message)
    this.name = 'WPValidationError'
  }
}

export class WPNotFoundError extends WPAPIError {
  constructor(type: string, slug: string) {
    super(`${type} not found: ${slug}`, 404)
    this.name = 'WPNotFoundError'
  }
}

export class WPForbiddenError extends WPAPIError {
  constructor(type: string, slug: string) {
    super(`${type} is private or restricted: ${slug}`, 403)
    this.name = 'WPForbiddenError'
  }
}

export class WPRateLimitError extends WPAPIError {
  constructor() {
    super('Rate limit exceeded', 429)
    this.name = 'WPRateLimitError'
  }
}

// ===== ISR Options =====

export interface ISROptions {
  revalidate?: number | false
  tags?: string[]
  cache?: RequestCache
}

export interface FetchOptions {
  page?: number
  perPage?: number
  embed?: boolean
  search?: string
  categories?: number[]
  tags?: number[]
  series?: number[]
  mediaTypes?: number[]
  orderBy?: 'date' | 'title' | 'modified'
  order?: 'asc' | 'desc'
  isr?: ISROptions
  cache?: ISROptions // Alias for isr
}

export interface PaginatedResponse<T> {
  data: T[]
  totalItems: number
  totalPages: number
  currentPage: number
}

// ===== Retry Configuration =====

interface RetryConfig {
  maxRetries: number
  initialDelayMs: number
  maxDelayMs: number
  backoffMultiplier: number
  retryableStatusCodes: number[]
}

const DEFAULT_RETRY_CONFIG: RetryConfig = {
  maxRetries: 3,
  initialDelayMs: 1000,
  maxDelayMs: 5000,
  backoffMultiplier: 2,
  retryableStatusCodes: [408, 429, 500, 502, 503, 504],
}

// ===== Utility Functions =====

/**
 * Sleep utility for delays
 */
async function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}

/**
 * Calculate exponential backoff delay with jitter
 */
function calculateBackoffDelay(
  attempt: number,
  config: RetryConfig
): number {
  const exponentialDelay = config.initialDelayMs * Math.pow(config.backoffMultiplier, attempt)
  const cappedDelay = Math.min(exponentialDelay, config.maxDelayMs)
  // Add jitter (±20%) to prevent thundering herd
  const jitter = cappedDelay * 0.2 * (Math.random() - 0.5)
  return Math.round(cappedDelay + jitter)
}

// ===== Rate Limiting =====

/**
 * Token bucket rate limiter
 * - Allows burst traffic up to bucket size
 * - Refills tokens at constant rate
 */
class TokenBucketRateLimiter {
  private tokens: number
  private lastRefill: number
  private readonly maxTokens: number
  private readonly refillRate: number // tokens per second

  constructor(maxTokens: number, refillRate: number) {
    this.maxTokens = maxTokens
    this.refillRate = refillRate
    this.tokens = maxTokens
    this.lastRefill = Date.now()
  }

  async tryAcquire(): Promise<void> {
    this.refillTokens()

    if (this.tokens >= 1) {
      this.tokens -= 1
      return
    }

    // Wait for next token
    const waitTimeMs = (1 / this.refillRate) * 1000
    await sleep(waitTimeMs)
    this.refillTokens()
    this.tokens -= 1
  }

  private refillTokens(): void {
    const now = Date.now()
    const elapsedSeconds = (now - this.lastRefill) / 1000
    const tokensToAdd = elapsedSeconds * this.refillRate

    this.tokens = Math.min(this.maxTokens, this.tokens + tokensToAdd)
    this.lastRefill = now
  }
}

// Global rate limiter instance (10 requests/sec, burst of 20)
const rateLimiter = new TokenBucketRateLimiter(20, 10)

/**
 * Reset the rate limiter (for testing)
 * @internal
 */
export function resetRateLimiter(): void {
  rateLimiter['tokens'] = rateLimiter['maxTokens']
  rateLimiter['lastRefill'] = Date.now()
}

// ===== Fetch Infrastructure =====

/**
 * Fetch with retry logic
 */
async function fetchWithRetry(
  url: string,
  options: RequestInit = {},
  retryConfig: RetryConfig = DEFAULT_RETRY_CONFIG
): Promise<Response> {
  let lastError: Error | null = null

  for (let attempt = 0; attempt < retryConfig.maxRetries; attempt++) {
    try {
      const response = await fetch(url, {
        ...options,
        headers: {
          'Content-Type': 'application/json',
          ...options.headers,
        },
      })

      // Success
      if (response.ok) {
        return response
      }

      // Check if status is retryable
      if (!retryConfig.retryableStatusCodes.includes(response.status)) {
        throw new WPAPIError(
          `HTTP ${response.status}: ${response.statusText}`,
          response.status,
          url
        )
      }

      lastError = new WPAPIError(
        `HTTP ${response.status}: ${response.statusText}`,
        response.status,
        url
      )

      // Don't sleep after last attempt
      if (attempt < retryConfig.maxRetries - 1) {
        const delay = calculateBackoffDelay(attempt, retryConfig)
        await sleep(delay)
      }
    } catch (error) {
      // If it's a WPAPIError from non-retryable status, re-throw immediately
      if (error instanceof WPAPIError && !retryConfig.retryableStatusCodes.includes(error.statusCode || 0)) {
        throw error
      }

      lastError = error instanceof Error ? error : new Error('Unknown error')

      // Don't retry on last attempt
      if (attempt === retryConfig.maxRetries - 1) {
        throw lastError
      }

      const delay = calculateBackoffDelay(attempt, retryConfig)
      await sleep(delay)
    }
  }

  throw lastError || new Error('Max retries exceeded')
}

/**
 * Fetch and validate response with Zod schema
 */
async function fetchAndValidate<T extends z.ZodTypeAny>(
  url: string,
  schema: T,
  options: RequestInit = {},
  retryConfig: RetryConfig = DEFAULT_RETRY_CONFIG
): Promise<z.infer<T>> {
  // Rate limit
  await rateLimiter.tryAcquire()

  // Fetch with retry
  const response = await fetchWithRetry(url, options, retryConfig)

  // Parse JSON
  const data = await response.json()

  // Validate with Zod
  const result = schema.safeParse(data)

  if (!result.success) {
    // Log detailed validation errors in development/test
    if (process.env.NODE_ENV !== 'production') {
      console.error('[Zod Validation Error]', {
        url,
        errors: result.error.issues.map(err => ({
          path: err.path.join('.'),
          message: err.message,
          code: err.code,
        }))
      })
    }
    throw new WPValidationError(
      `Validation failed for ${url}`,
      result.error
    )
  }

  return result.data
}

/**
 * Fetch and validate response with Zod schema, returning both data and response
 * Used when response headers are needed (e.g., pagination metadata)
 */
async function fetchAndValidateWithResponse<T extends z.ZodTypeAny>(
  url: string,
  schema: T,
  options: RequestInit = {},
  retryConfig: RetryConfig = DEFAULT_RETRY_CONFIG
): Promise<{ data: z.infer<T>; response: Response }> {
  // Rate limit
  await rateLimiter.tryAcquire()

  // Fetch with retry
  const response = await fetchWithRetry(url, options, retryConfig)

  // Parse JSON
  const data = await response.json()

  // Validate with Zod
  const result = schema.safeParse(data)

  if (!result.success) {
    // Log detailed validation errors in development/test
    if (process.env.NODE_ENV !== 'production') {
      console.error('[Zod Validation Error]', {
        url,
        errors: result.error.issues.map(err => ({
          path: err.path.join('.'),
          message: err.message,
          code: err.code,
        }))
      })
    }
    throw new WPValidationError(
      `Validation failed for ${url}`,
      result.error
    )
  }

  return { data: result.data, response }
}

/**
 * Build query parameters from options
 */
function buildQueryParams(options: Omit<FetchOptions, 'isr'> = {}): string {
  const params = new URLSearchParams()

  if (options.page) params.append('page', options.page.toString())
  if (options.perPage) params.append('per_page', options.perPage.toString())
  if (options.embed) params.append('_embed', 'true')
  if (options.search) params.append('search', options.search)
  if (options.categories)
    params.append('categories', options.categories.join(','))
  if (options.tags) params.append('tags', options.tags.join(','))
  if (options.series) params.append('series', options.series.join(','))
  // `media-type` (hyphen) is the taxonomy's rest_base, not its slug
  if (options.mediaTypes)
    params.append('media-type', options.mediaTypes.join(','))
  if (options.orderBy) params.append('orderby', options.orderBy)
  if (options.order) params.append('order', options.order)

  const queryString = params.toString()
  return queryString ? `?${queryString}` : ''
}

/**
 * Build Next.js cache options for fetch
 */
/**
 * Seconds a WordPress response may be reused when a caller does not say.
 *
 * Next 16 does not cache fetches by default, and this function used to return an
 * empty object when given no ISR options — so every call site that omitted them
 * went to WordPress on every single request. app/sitemap.ts was one. In practice
 * that meant every dev page load and every E2E test hit the origin directly.
 * (Build-time export workers already share uncached fetch results between
 * themselves, so builds were not affected the same way.)
 *
 * That is the demand side of the origin saturation that took jazzsequence.com
 * down on 2026-09-08: PHP workers exhausted, REST timing out entirely, and
 * builds failing because /, /games and /sitemap.xml each exceeded 60 seconds.
 * Caching at the origin is the other half; not asking for the same data
 * repeatedly is this half.
 *
 * An hour matches the revalidate the routes already set explicitly. Callers that
 * need freshness still say so — /search passes 0 — and an explicit 0 is honoured
 * rather than overridden.
 */
const DEFAULT_REVALIDATE_SECONDS = 3600

function buildISROptions(options: ISROptions = {}): RequestInit {
  const cacheOptions: RequestInit = {}

  // An explicit fetch cache mode suppresses the DEFAULT revalidate, but keeps an
  // explicit one. Next does not throw when both are present — patch-fetch.js
  // warns, and only for genuinely conflicting pairs such as no-store with a
  // positive revalidate, then unsets both itself. Silently dropping a caller's
  // explicit revalidate would be the worse behaviour.
  if (options.cache !== undefined) {
    cacheOptions.cache = options.cache
    const next = {
      ...(options.revalidate !== undefined && { revalidate: options.revalidate }),
      ...(options.tags && { tags: options.tags }),
    }
    if (Object.keys(next).length > 0) {
      cacheOptions.next = next
    }
    return cacheOptions
  }

  cacheOptions.next = {
    revalidate: options.revalidate !== undefined ? options.revalidate : DEFAULT_REVALIDATE_SECONDS,
    ...(options.tags && { tags: options.tags }),
  }

  return cacheOptions
}

/**
 * Create cache tags for content type
 */
export function createCacheTags(
  type: string,
  slug?: string,
  additionalTags: string[] = []
): string[] {
  const tags = [type]
  if (slug) {
    tags.push(`${type}:${slug}`)
  }
  return [...tags, ...additionalTags]
}

// ===== Post Type Configuration =====

interface PostTypeConfig<T> {
  endpoint: string      // e.g., 'gc_game', 'rb_recipe'
  displayName: string   // e.g., 'Game', 'Recipe'
  schema: z.ZodType<T>  // Zod schema for single item
  arraySchema: z.ZodType<T[]> // Zod schema for array
}

// Post type configurations
const POST_CONFIG: PostTypeConfig<WPPost> = {
  endpoint: 'posts',
  displayName: 'Post',
  schema: WPPostSchema as z.ZodType<WPPost>,
  arraySchema: WPPostsSchema as z.ZodType<WPPost[]>,
}

const PAGE_CONFIG: PostTypeConfig<WPPage> = {
  endpoint: 'pages',
  displayName: 'Page',
  schema: WPPageSchema as z.ZodType<WPPage>,
  arraySchema: WPPagesSchema as z.ZodType<WPPage[]>,
}

const GAME_CONFIG: PostTypeConfig<WPGame> = {
  endpoint: 'gc_game',
  displayName: 'Game',
  schema: WPGameSchema as z.ZodType<WPGame>,
  arraySchema: WPGamesSchema as z.ZodType<WPGame[]>,
}

const RECIPE_CONFIG: PostTypeConfig<WPRecipe> = {
  endpoint: 'rb_recipe',
  displayName: 'Recipe',
  schema: WPRecipeSchema as z.ZodType<WPRecipe>,
  arraySchema: WPRecipesSchema as z.ZodType<WPRecipe[]>,
}

const MEDIA_CONFIG: PostTypeConfig<WPMedia> = {
  endpoint: 'media-items',
  displayName: 'Media',
  schema: WPMediaSchema as z.ZodType<WPMedia>,
  arraySchema: WPMediaItemsSchema as z.ZodType<WPMedia[]>,
}

const ARTIST_CONFIG: PostTypeConfig<WPArtist> = {
  endpoint: 'plague-artist',
  displayName: 'Artist',
  schema: WPArtistSchema as z.ZodType<WPArtist>,
  arraySchema: WPArtistsSchema as z.ZodType<WPArtist[]>,
}

const MOVIE_CONFIG: PostTypeConfig<WPMovie> = {
  endpoint: 'movie',
  displayName: 'Movie',
  schema: WPMovieSchema as z.ZodType<WPMovie>,
  arraySchema: WPMoviesSchema as z.ZodType<WPMovie[]>,
}

const ADDRESS_CONFIG: PostTypeConfig<WPAddress> = {
  endpoint: 'ab_address',
  displayName: 'Address',
  schema: WPAddressSchema as z.ZodType<WPAddress>,
  arraySchema: WPAddressesSchema as z.ZodType<WPAddress[]>,
}

// Union type for all post type configs
type AnyPostTypeConfig =
  | PostTypeConfig<WPPost>
  | PostTypeConfig<WPPage>
  | PostTypeConfig<WPGame>
  | PostTypeConfig<WPRecipe>
  | PostTypeConfig<WPMedia>
  | PostTypeConfig<WPArtist>
  | PostTypeConfig<WPMovie>
  | PostTypeConfig<WPAddress>;

// Post type configuration map
const POST_TYPE_CONFIGS: Record<string, AnyPostTypeConfig> = {
  posts: POST_CONFIG,
  pages: PAGE_CONFIG,
  gc_game: GAME_CONFIG,
  rb_recipe: RECIPE_CONFIG,
  media: MEDIA_CONFIG,
  'plague-artist': ARTIST_CONFIG,
  movie: MOVIE_CONFIG,
  ab_address: ADDRESS_CONFIG,
}

// ===== Generic Functions (WordPress-native naming) =====

/**
 * Internal DRY helper using PostTypeConfig
 */
async function fetchPostTypeList<T>(
  config: PostTypeConfig<T>,
  options: FetchOptions = {}
): Promise<WPAPIListResponse<T>> {
  const { isr, cache, ...fetchOpts } = options
  const queryParams = buildQueryParams(fetchOpts)
  const url = `${API_BASE_URL}/${config.endpoint}${queryParams}`

  // Auto-generate cache tags if ISR enabled but no tags provided
  const isrOptions = cache || isr || {}
  if (!isrOptions.tags) {
    isrOptions.tags = createCacheTags(config.endpoint)
  }

  const cacheOptions = buildISROptions(isrOptions)

  try {
    return await fetchAndValidate(url, config.arraySchema, cacheOptions)
  } catch (error) {
    // Re-throw validation errors as-is (preserve "validation" in message)
    if (error instanceof WPValidationError) {
      throw error
    }

    // Use lowercase plural for error messages (e.g., "posts", "pages")
    const errorType = config.endpoint === 'posts' ? 'posts'
      : config.endpoint === 'pages' ? 'pages'
      : config.endpoint === 'gc_game' ? 'games'
      : config.endpoint === 'rb_recipe' ? 'recipes'
      : config.endpoint === 'plague-artist' ? 'artists'
      : config.endpoint === 'movie' ? 'movies'
      : config.endpoint === 'media-items' ? 'media'
      : config.endpoint === 'ab_address' ? 'addresses'
      : config.endpoint

    // Preserve status code if it's a WPAPIError
    const statusCode = error instanceof WPAPIError ? error.statusCode : undefined

    throw new WPAPIError(
      `Failed to fetch ${errorType}`,
      statusCode,
      config.endpoint
    )
  }
}

/**
 * Generic wrapper for single item (internal DRY helper)
 */
async function fetchPostTypeItem<T>(
  config: PostTypeConfig<T>,
  slug: string,
  options: Omit<FetchOptions, 'search'> = {}
): Promise<T> {
  const { isr, cache, ...fetchOpts } = options
  const queryParams = buildQueryParams(fetchOpts)
  const baseQuery = queryParams ? `&${queryParams.slice(1)}` : ''
  const url = `${API_BASE_URL}/${config.endpoint}?slug=${slug}${baseQuery}`

  // Auto-generate cache tags if ISR enabled but no tags provided
  const isrOptions = cache || isr || {}
  if (!isrOptions.tags) {
    isrOptions.tags = createCacheTags(config.endpoint, slug)
  }

  const cacheOptions = buildISROptions(isrOptions)

  try {
    const data = await fetchAndValidate(url, config.arraySchema, cacheOptions)

    if (!data.length) {
      throw new WPNotFoundError(config.displayName, slug)
    }

    return data[0]
  } catch (error) {
    // Re-throw specific error types as-is
    if (error instanceof WPNotFoundError) {
      throw error
    }
    if (error instanceof WPForbiddenError) {
      throw error
    }
    if (error instanceof WPValidationError) {
      throw error
    }
    // 401/403 from WordPress = private or restricted content
    if (error instanceof WPAPIError && (error.statusCode === 401 || error.statusCode === 403)) {
      throw new WPForbiddenError(config.displayName, slug)
    }

    // Use lowercase singular for error messages
    const errorType = config.endpoint === 'posts' ? 'post'
      : config.endpoint === 'pages' ? 'page'
      : config.endpoint === 'gc_game' ? 'game'
      : config.endpoint === 'rb_recipe' ? 'recipe'
      : config.endpoint === 'plague-artist' ? 'artist'
      : config.endpoint === 'movie' ? 'movie'
      : config.endpoint === 'media-items' ? 'media item'
      : config.endpoint === 'ab_address' ? 'address'
      : config.endpoint

    // Preserve status code if it's a WPAPIError
    const statusCode = error instanceof WPAPIError ? error.statusCode : undefined

    throw new WPAPIError(
      `Failed to fetch ${errorType}`,
      statusCode,
      config.endpoint
    )
  }
}

// ===== Public API Functions =====

/**
 * Fetch list of posts from any post type
 * @param postType - Post type endpoint (e.g., 'posts', 'gc_game', 'rb_recipe')
 * @param options - Fetch options (pagination, search, ISR, etc.)
 */
export async function fetchPosts<T = WPContent>(
  postType: string,
  options: FetchOptions = {}
): Promise<WPAPIListResponse<T>> {
  const config = POST_TYPE_CONFIGS[postType]
  if (!config) {
    throw new WPAPIError(
      `Unknown post type: ${postType}`,
      undefined,
      postType
    )
  }
  return fetchPostTypeList(config as PostTypeConfig<T>, options)
}

/**
 * Fetch posts with pagination metadata
 * @param postType - Post type endpoint (e.g., 'posts', 'gc_game', 'rb_recipe')
 * @param options - Fetch options (pagination, embed, ISR, etc.)
 * @returns Posts data with pagination metadata from response headers
 */
export async function fetchPostsWithPagination<T = WPContent>(
  postType: string,
  options: FetchOptions = {}
): Promise<PaginatedResponse<T>> {
  const config = POST_TYPE_CONFIGS[postType]
  if (!config) {
    throw new WPAPIError(
      `Unknown post type: ${postType}`,
      undefined,
      postType
    )
  }

  const { isr, cache, ...fetchOpts } = options
  const queryParams = buildQueryParams(fetchOpts)
  const url = `${API_BASE_URL}/${config.endpoint}${queryParams}`

  // Auto-generate cache tags if ISR enabled but no tags provided
  const isrOptions = cache || isr || {}
  if (!isrOptions.tags) {
    isrOptions.tags = createCacheTags(config.endpoint)
  }

  const cacheOptions = buildISROptions(isrOptions)

  try {
    const { data, response } = await fetchAndValidateWithResponse(
      url,
      config.arraySchema,
      cacheOptions
    )

    // Extract pagination metadata from headers
    const totalItems = parseInt(response.headers.get('X-WP-Total') || '0', 10) || data.length
    const totalPages = parseInt(response.headers.get('X-WP-TotalPages') || '1', 10)
    const currentPage = options.page || 1

    return {
      data: data as T[],
      totalItems,
      totalPages,
      currentPage,
    }
  } catch (error) {
    // Re-throw validation errors as-is
    if (error instanceof WPValidationError) {
      throw error
    }

    // Use lowercase plural for error messages
    const errorType = config.endpoint
    throw new WPAPIError(
      `Failed to fetch ${errorType} with pagination`,
      undefined,
      config.endpoint
    )
  }
}

/**
 * Fetch single post by slug from any post type
 * @param postType - Post type endpoint (e.g., 'posts', 'gc_game', 'rb_recipe')
 * @param slug - Post slug
 * @param options - Fetch options (pagination, embed, ISR, etc.)
 */
export async function fetchPost<T = WPContent>(
  postType: string,
  slug: string,
  options: Omit<FetchOptions, 'search'> = {}
): Promise<T> {
  const config = POST_TYPE_CONFIGS[postType]
  if (!config) {
    throw new WPAPIError(
      `Unknown post type: ${postType}`,
      undefined,
      postType
    )
  }
  return fetchPostTypeItem(config as PostTypeConfig<T>, slug, options)
}

// ===== Menu Functions =====

/**
 * Fetch all available menus
 * @param options - ISR options for caching
 */
export async function fetchMenus(
  options: Pick<FetchOptions, 'isr' | 'cache'> = {}
): Promise<WPMenu[]> {
  const { isr, cache } = options
  const url = `${API_BASE_URL}/menus`

  // Auto-generate cache tags if ISR enabled but no tags provided
  const isrOptions = cache || isr || {}
  if (!isrOptions.tags) {
    isrOptions.tags = createCacheTags('menus')
  }

  const cacheOptions = buildISROptions(isrOptions)

  try {
    return await fetchAndValidate(url, WPMenusSchema, {
      ...cacheOptions,
      headers: {
        ...getAuthHeaders(),
      },
    })
  } catch (error) {
    // Re-throw validation errors as-is
    if (error instanceof WPValidationError) {
      throw error
    }

    // Preserve status code if it's a WPAPIError
    const statusCode = error instanceof WPAPIError ? error.statusCode : undefined

    throw new WPAPIError(
      'Failed to fetch menus',
      statusCode,
      'menus'
    )
  }
}

/**
 * Fetch menu items for a specific menu.
 * Uses the classic WordPress menu REST API, managed via MCP since FSE themes
 * remove the Appearance > Menus admin UI. Menu ID 1698 is the dedicated
 * Next.js header menu maintained independently of the FSE block navigation.
 *
 * @param menuId - Classic menu ID (e.g. 1698 for the Next.js header menu)
 * @param options - ISR options for caching
 */
export async function fetchMenuItems(
  menuId: number,
  options: Pick<FetchOptions, 'isr' | 'cache'> = {}
): Promise<WPMenuItem[]> {
  const { isr, cache } = options
  const url = `${API_BASE_URL}/menu-items?menus=${menuId}`

  // Auto-generate cache tags if ISR enabled but no tags provided
  const isrOptions = cache || isr || {}
  if (!isrOptions.tags) {
    isrOptions.tags = createCacheTags('menu-items', `menu-${menuId}`)
  }

  const cacheOptions = buildISROptions(isrOptions)

  try {
    const items = await fetchAndValidate(url, WPMenuItemsSchema, {
      ...cacheOptions,
      headers: {
        ...getAuthHeaders(),
      },
    })
    // Resolve which links are local here, on the server. Navigation is a client component and
    // WORDPRESS_BASE_URL is not visible in the browser bundle, so doing it there could pick a
    // different backend host than the server render did.
    return items.map((item) => ({ ...item, url: transformMenuUrl(item.url) }))
  } catch (error) {
    // Re-throw validation errors as-is
    if (error instanceof WPValidationError) {
      throw error
    }

    // Preserve status code if it's a WPAPIError
    const statusCode = error instanceof WPAPIError ? error.statusCode : undefined

    throw new WPAPIError(
      'Failed to fetch menu items',
      statusCode,
      'menu-items'
    )
  }
}

// ===== Games Collector Functions =====

/**
 * Fetch all published games from the custom public REST endpoint.
 * No authentication required. Fetches up to 500 games in a single request.
 *
 * @see GET /wp-json/gc/v1/games
 */
export async function fetchGames(
  options: Pick<FetchOptions, 'isr' | 'cache'> = {}
): Promise<GCGame[]> {
  const { isr, cache } = options
  const url = `${GC_API_BASE_URL}/games?per_page=500&orderby=title&order=ASC`

  const isrOptions = cache || isr || { revalidate: 3600 }
  if (!isrOptions.tags) {
    isrOptions.tags = ['gc_game', 'games']
  }

  const cacheOptions = buildISROptions(isrOptions)

  try {
    return await fetchAndValidate(url, GCGamesSchema, cacheOptions)
  } catch (error) {
    if (error instanceof WPValidationError) {
      throw error
    }
    const statusCode = error instanceof WPAPIError ? error.statusCode : undefined
    throw new WPAPIError('Failed to fetch games', statusCode, 'gc/v1/games')
  }
}

/**
 * Fetch a WordPress tag by its slug.
 * Returns the first matching tag or throws WPNotFoundError if not found.
 *
 * @see GET /wp-json/wp/v2/tags?slug=<slug>
 */
export async function fetchTagBySlug(
  slug: string,
  options: Pick<FetchOptions, 'isr' | 'cache'> = {}
): Promise<WPTag> {
  const { isr, cache } = options
  const url = `${API_BASE_URL}/tags?slug=${encodeURIComponent(slug)}`

  const isrOptions = cache || isr || {}
  if (!isrOptions.tags) {
    isrOptions.tags = [`tag-${slug}`]
  }

  const cacheOptions = buildISROptions(isrOptions)

  try {
    const tags = await fetchAndValidate(url, WPTagsSchema, cacheOptions)
    if (tags.length === 0) {
      throw new WPNotFoundError('tag', slug)
    }
    return tags[0] as WPTag
  } catch (error) {
    if (error instanceof WPNotFoundError || error instanceof WPValidationError) {
      throw error
    }
    const statusCode = error instanceof WPAPIError ? error.statusCode : undefined
    throw new WPAPIError(`Failed to fetch tag: ${slug}`, statusCode, 'tags')
  }
}

/**
 * Fetch a single category by its slug.
 *
 * @see GET /wp-json/wp/v2/categories?slug=<slug>
 */
export async function fetchCategoryBySlug(
  slug: string,
  options: Pick<FetchOptions, 'isr' | 'cache'> = {}
): Promise<WPCategory> {
  const { isr, cache } = options
  const url = `${API_BASE_URL}/categories?slug=${encodeURIComponent(slug)}`

  const isrOptions = cache || isr || {}
  if (!isrOptions.tags) {
    isrOptions.tags = [`category-${slug}`]
  }

  const cacheOptions = buildISROptions(isrOptions)

  try {
    const categories = await fetchAndValidate(url, WPCategoriesSchema, cacheOptions)
    if (categories.length === 0) {
      throw new WPNotFoundError('category', slug)
    }
    return categories[0] as WPCategory
  } catch (error) {
    if (error instanceof WPNotFoundError || error instanceof WPValidationError) {
      throw error
    }
    const statusCode = error instanceof WPAPIError ? error.statusCode : undefined
    throw new WPAPIError(`Failed to fetch category: ${slug}`, statusCode, 'categories')
  }
}

/**
 * Fetch a single series by its slug (Organize Series plugin).
 *
 * @see GET /wp-json/wp/v2/series?slug=<slug>
 */
export async function fetchSeriesBySlug(
  slug: string,
  options: Pick<FetchOptions, 'isr' | 'cache'> = {}
): Promise<WPSeries> {
  const { isr, cache } = options
  const url = `${API_BASE_URL}/series?slug=${encodeURIComponent(slug)}`

  const isrOptions = cache || isr || {}
  if (!isrOptions.tags) {
    isrOptions.tags = [`series-${slug}`]
  }

  const cacheOptions = buildISROptions(isrOptions)

  try {
    const seriesList = await fetchAndValidate(url, WPSeriesListSchema, cacheOptions)
    if (seriesList.length === 0) {
      throw new WPNotFoundError('series', slug)
    }
    return seriesList[0] as WPSeries
  } catch (error) {
    if (error instanceof WPNotFoundError || error instanceof WPValidationError) {
      throw error
    }
    const statusCode = error instanceof WPAPIError ? error.statusCode : undefined
    throw new WPAPIError(`Failed to fetch series: ${slug}`, statusCode, 'series')
  }
}

/**
 * Fetch every media_type term used by the media CPT.
 *
 * `hide_empty=true` so a taxonomy term with no published media never renders as
 * a dead filter. Returns terms in the API's default order (name, ascending).
 *
 * @see GET /wp-json/wp/v2/media-type?per_page=100&hide_empty=true
 */
export async function fetchMediaTypes(
  options: Pick<FetchOptions, 'isr' | 'cache'> = {}
): Promise<WPMediaType[]> {
  const { isr, cache } = options
  const url = `${API_BASE_URL}/media-type?per_page=100&hide_empty=true`

  const isrOptions = cache || isr || {}
  if (!isrOptions.tags) {
    isrOptions.tags = ['media-type']
  }

  const cacheOptions = buildISROptions(isrOptions)

  try {
    return (await fetchAndValidate(url, WPMediaTypesSchema, cacheOptions)) as WPMediaType[]
  } catch (error) {
    if (error instanceof WPValidationError) {
      throw error
    }
    const statusCode = error instanceof WPAPIError ? error.statusCode : undefined
    throw new WPAPIError('Failed to fetch media types', statusCode, 'media-type')
  }
}
