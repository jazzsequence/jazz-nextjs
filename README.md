# jazzsequence on Next.js

[![Test on Pantheon](https://github.com/jazzsequence/jazz-nextjs/actions/workflows/test-pantheon.yml/badge.svg)](https://github.com/jazzsequence/jazz-nextjs/actions/workflows/test-pantheon.yml)

A Next.js application for [jazzsequence.com](https://jazzsequence.com) that integrates with WordPress REST API to display content from various custom post types.

## Project Overview

This is a headless Next.js frontend for jazzsequence.com, consuming content from a WordPress backend via the REST API. The application is deployed on Pantheon's Next.js infrastructure.

### Key Features

- **WordPress REST API Client**: Production-ready client with retry logic, rate limiting, and Zod validation
  - Generic `fetchPosts(postType, options)` API for all content types
  - Exponential backoff with jitter (±20%) for transient failures
  - Token bucket rate limiting (10 req/sec, burst of 20)
  - Automatic ISR cache tag generation for Next.js
  - Custom error classes with detailed context
- **Type Safety**: Full TypeScript implementation with runtime Zod schema validation
- **HTML Sanitization**: Context-aware sanitization — `sanitize-html` (server components), `dompurify` (client components), `stripHtml()` (plain-text excerpts)
- **Testing**: Comprehensive unit and E2E test coverage
  - Unit tests with Vitest + happy-dom
  - E2E tests with Playwright against live Pantheon environments
  - Automated Playwright report deployment to GitHub Pages
- **Deployment**: Optimized for Pantheon's Next.js hosting platform
- **Edge cache invalidation**: `@pantheon-systems/nextjs-cache-handler` v0.11.0, subclassed in `cacheHandler.mjs` to bound `ensureInitialized()`, handles GCDN cache clearing internally — the `GcsCacheHandler` (configured in `cacheHandler.mjs`) maintains a tag-to-key mapping and calls the Pantheon outbound proxy directly on `revalidateTag()` / `revalidatePath()`. As of v0.9.0, `revalidateTag()` marks entries stale via the shared `tagsManifest` rather than deleting them, so the last-good value stays servable while Next revalidates in the background

### Implemented Routes

| Route | Description |
|---|---|
| `/` | Homepage with recent posts and personalized greeting |
| `/page/[page]` | Homepage pagination |
| `/posts` | Post archive with pagination |
| `/posts/[slug]` | Individual post pages |
| `/posts/page/[page]` | Paginated posts archive pages |
| `/[slug]` | WordPress pages (e.g. `/music`, `/about`) |
| `/[slug]/[child]` | Child pages (e.g. `/music/loafmen`) |
| `/games` | Board game collection with filtering and modal detail view |
| `/media` | Media CPT listing (paginated, 12/page); `?type=<slug>` filters by media type |
| `/media/[slug]` | Individual media detail pages |
| `/media/page/[page]` | Paginated media archive pages |
| `/tag/[slug]` | Tag archive pages |
| `/category/[slug]` | Category archive pages |
| `/series/[slug]` | Series archive pages (Organize Series plugin) |
| `/search` | Search results page (always fresh; filter tabs: All/Posts/Media) |
| `/style-guide` | Design system style guide |

## Getting Started

### Prerequisites

- Node.js 24.x (managed via `.nvmrc` — run `nvm use`)
- npm 11.x

### Installation

```bash
npm install
```

### Local Development

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) to view the application.

### Build for Production

```bash
npm run build
npm start

# Test standalone build locally (production mode)
npm run start:test
```

The `start:test` script starts the standalone server on port 3000 and runs E2E tests against it, simulating the Pantheon production environment.

### Testing

**Current Status**: ✅ All tests passing

```bash
# Unit and integration tests (Vitest), single run
npm test -- --run

# Watch mode — bare `npm test` is `vitest` with no `run`, so it watches and never exits
npm test

# End-to-end tests (Playwright — runs against live Pantheon dev site)
npm run test:e2e
```

**Playwright Reports**: E2E test results are automatically deployed to GitHub Pages at:
```
https://jazzsequence.github.io/jazz-nextjs/reports/{run_id}
```

### Cache Revalidation

Force ISR cache revalidation on the target environment:

```bash
# Revalidate all common tags (posts, pages, menu, header, media, games)
npm run revalidate

# Revalidate specific tag(s)
npm run revalidate -- menu
npm run revalidate -- menu header posts

# Target a different environment
BASE_URL=https://live-jazz-nextjs15.pantheonsite.io npm run revalidate -- menu
```

Requires `REVALIDATE_SECRET` in `.env.local`. Useful after WordPress menu changes, page edits, or any content that isn't automatically revalidated via webhook.

### Linting

```bash
npm run lint
```

## WordPress API Client Usage

The WordPress API client provides a generic interface for all post types:

```typescript
import { fetchPosts, fetchPost, fetchPostsWithPagination, fetchTagBySlug } from '@/lib/wordpress/client'

// Fetch posts with pagination
const result = await fetchPostsWithPagination('posts', { page: 1, perPage: 10, embed: true })

// Fetch all games (custom endpoint)
const games = await fetchGames({ isr: { revalidate: 3600, tags: ['gc_game'] } })

// Fetch single post
const post = await fetchPost('posts', 'my-post-slug')

// Look up a tag by slug (returns id, name, count, etc.)
const tag = await fetchTagBySlug('teh-s3quence')
```

**Supported Post Types:**
- `posts` - WordPress posts
- `pages` - WordPress pages
- `gc_game` - Board games (also has dedicated `fetchGames()` via custom endpoint)

See [API_CLIENT_DESIGN.md](docs/API_CLIENT_DESIGN.md) for complete documentation.

## Project Structure

```
jazz-nextjs/
├── app/                      # Next.js App Router pages
│   ├── page.tsx             # Homepage
│   ├── layout.tsx           # Root layout
│   ├── [slug]/              # WordPress pages (e.g. /music, /about)
│   │   ├── page.tsx
│   │   └── [child]/page.tsx # Child pages (e.g. /music/loafmen)
│   ├── games/page.tsx       # Board game collection
│   ├── posts/               # Blog posts
│   │   ├── page.tsx         # Posts archive
│   │   ├── [slug]/page.tsx  # Individual post
│   │   └── page/[page]/     # Paginated posts
│   ├── tag/[slug]/page.tsx  # Tag archives
│   ├── category/[slug]/     # Category archives
│   └── series/[slug]/       # Series archives (Organize Series)
├── src/
│   ├── components/          # React components
│   │   ├── games/           # GameCard, GameModal, GamesGrid, utils
│   │   ├── FeaturedImage.tsx    # Post hero image with fallback
│   │   ├── Footer.tsx
│   │   ├── GalleryLightbox.tsx  # Gallery grid + lightbox with captions
│   │   ├── Greeting.tsx         # Personalized greeting (server)
│   │   ├── GreetingClient.tsx   # Personalized greeting (client)
│   │   ├── Navigation.tsx
│   │   ├── OpenSocialFollow.tsx # ActivityPub / Mastodon follow widget
│   │   ├── Pagination.tsx
│   │   ├── PostBodyImage.tsx    # Inline post image with broken-URL fallback
│   │   ├── PostCard.tsx
│   │   ├── PostContent.tsx
│   │   ├── PostsList.tsx
│   │   └── TwitterScriptLoader.tsx  # Lazy-loads Twitter widgets.js
│   └── lib/
│       └── wordpress/       # WordPress API integration
│           ├── client.ts    # API client (retry, rate limiting, ISR, validation)
│           ├── types.ts     # TypeScript type definitions
│           ├── schemas.ts   # Zod validation schemas
│           └── greeting.ts  # Greeting utility
├── tests/                   # All test files (mirrors src/app structure)
│   ├── app/                 # Page component tests
│   ├── components/          # Component unit tests
│   ├── lib/wordpress/       # API client tests
│   ├── e2e/                 # Playwright E2E tests
│   └── mocks/               # MSW handlers
├── scripts/
│   └── slack-notify.js      # Slack deployment notifications
├── config/
│   ├── vitest.config.ts
│   └── playwright.config.ts
├── docs/                    # Project documentation
├── .claude/                 # Reviewer workflow enforcement hooks
├── .githooks/               # Pre-commit hook source (install via .githooks/install.sh)
└── CLAUDE.md                # Development standards and workflow
```

## Documentation

### Architecture & API
- **[API_CLIENT_DESIGN.md](docs/API_CLIENT_DESIGN.md)** - WordPress API client architecture and design
- **[BACKEND_MIGRATION.md](docs/BACKEND_MIGRATION.md)** - Guide for moving the WordPress backend to a separate host
- **[architecture/SLACK_NOTIFICATIONS.md](docs/architecture/SLACK_NOTIFICATIONS.md)** - Deployment Slack notification architecture

### Configuration & Deployment
- **[configuration/DEPLOYMENT.md](docs/configuration/DEPLOYMENT.md)** - Complete deployment guide for Pantheon
- **[configuration/build-and-test.md](docs/configuration/build-and-test.md)** - Build commands and quality checks
- **[configuration/git-workflow.md](docs/configuration/git-workflow.md)** - Commit practices and git safety

### Workflows
- **[workflows/mcp-server.md](docs/workflows/mcp-server.md)** - WordPress MCP server usage (critical)
- **[workflows/tdd-workflow.md](docs/workflows/tdd-workflow.md)** - Test-driven development methodology

### Features & Personalization
- **[PERSONALIZATION.md](docs/PERSONALIZATION.md)** - Altis Experience Blocks integration: how personalized content works, how to add new variants/audiences, who does what

### Content & Testing
- **[CONTENT_UPDATES.md](docs/CONTENT_UPDATES.md)** - Content synchronization strategies and ISR
- **[TESTING.md](docs/TESTING.md)** - Testing guide and TDD methodology

### AI & Process
- **[AI_USAGE.md](docs/AI_USAGE.md)** - How AI tools are used in development
- **[REVIEWER_WORKFLOW.md](docs/REVIEWER_WORKFLOW.md)** - Pre-commit reviewer agent enforcement
- **[REVIEWER_SETUP.md](docs/REVIEWER_SETUP.md)** - Reviewer workflow setup guide
- **[CLAUDE.md](CLAUDE.md)** - Development standards and workflow
- **[AGENTS.md](AGENTS.md)** - Agent workflows and pre-commit review process

## Technology Stack

### Core
- **Next.js** - React framework with App Router and Turbopack (not pinned; Dependabot ignores the 16.3.x line, see `docs/configuration/DEPLOYMENT.md`)
- **React 19.2.8** - UI library
- **TypeScript 5** - Type safety
- **Node.js 24.13.0** - Runtime (matches Pantheon, managed via `.nvmrc`)

### WordPress Integration
- **Generic API Client** - Ultra-DRY `fetchPosts(postType)` API for all content types
- **Zod 4** - Runtime schema validation with custom error classes
- **Retry Logic** - Exponential backoff with jitter (3 retries max, 1s → 2s → 4s)
- **Rate Limiting** - Token bucket algorithm (10 req/sec sustained, 20 burst)
- **sanitize-html** / **dompurify** - HTML sanitization (server / client respectively)
- **html-react-parser 6** - Safe HTML parsing
- **@pantheon-systems/nextjs-cache-handler 0.11.0** - Persistent ISR caching with built-in edge cache clearing; `cacheHandler.mjs` bounds its initialise (live still pinned to 0.9.0, see DEPLOYMENT.md)

### Testing
- **Vitest 4** with happy-dom - Unit and integration testing
- **Playwright** - End-to-end testing against live Pantheon environments
- **MSW** - API mocking
- **Testing Library** - React component testing

### Build & Dev Tools
- **Tailwind CSS 4.3** - Styling framework (config via `@theme` in `app/globals.css`)
- **framer-motion** - Layout and filter animations (games grid)
- **Sharp** - Image optimization
- **ESLint 9** / **eslint-config-next 16** - Code linting with native flat config

## Deployment

The application is deployed on Pantheon's Next.js infrastructure via a branch-based promotion model. The Pantheon GitHub App watches the repository and reacts to branch pushes and Git tags.

### Branch Strategy

```mermaid
flowchart LR
    subgraph branches["Branches (GitHub)"]
        direction TB
        F["feature/*"]
        M["main"]
        T["test"]
        L["live"]
        F -->|"PR merged"| M
        M -->|"merge (test first)"| T
        T -->|"merge"| L
        M -->|"merge (skip test)"| L
    end

    subgraph pantheon["Pantheon Environments"]
        direction TB
        PR["Multidev\npr-N-jazz-nextjs15"]
        DEV["Dev\ndev-jazz-nextjs15"]
        TEST["Test\ntest-jazz-nextjs15"]
        LIVE["Live\nlive-jazz-nextjs15"]
    end

    F -.->|"open PR"| PR
    M -->|"GitHub App"| DEV
    T -->|"promote-pantheon.yml\n→ pantheon_test_N"| TEST
    L -->|"promote-pantheon.yml\n→ pantheon_live_N"| LIVE
```

| Branch | Pantheon Environment | Trigger |
|---|---|---|
| `feature/*` | Multidev (`pr-N`) | Open pull request |
| `main` | Dev | Push / PR merge (always) |
| `test` | Test | Push/merge → CI creates `pantheon_test_N` tag |
| `live` | Live | Push/merge → CI creates `pantheon_live_N` tag |

Promotion is **non-linear and tag-based** — there is no forced sequence:
- `main` always auto-deploys to **Dev** via the Pantheon GitHub App.
- `main` can be merged to **`test`** to validate in the test environment before going live.
- `main` can be merged directly to **`live`** to publish immediately without going through `test`.
- `test` can be merged to **`live`** via the traditional path.

Merging to `test` or `live` automatically creates the correct Pantheon deployment tag (`pantheon_test_N` or `pantheon_live_N`) via the [promote-pantheon](.github/workflows/promote-pantheon.yml) GitHub Actions workflow. No manual tagging required.

See [configuration/DEPLOYMENT.md](docs/configuration/DEPLOYMENT.md) for complete deployment documentation.

## Configuration

The `next.config.ts` includes:
- `output: "standalone"` - Required for Pantheon deployment
- Image optimization for DigitalOcean CDN (WordPress media storage)
- React strict mode enabled

## Environment Variables

Environment variables should be configured as Pantheon secrets, never committed to the repository. Changing one takes a rebuild before the application sees it — see `docs/configuration/DEPLOYMENT.md`.

Variables:
- `WORDPRESS_BASE_URL` - The WordPress backend, e.g. `app.jazzsequence.com` (https is assumed; give `http://localhost:8080` to override). Defaults to `https://app.jazzsequence.com` (`jazzsequence.com` itself is this app, not the backend). The REST paths are fixed in code, so this is the only variable naming the backend. A malformed value fails the build. The older `WORDPRESS_API_URL` is still honoured when this is unset; `GC_API_URL` is no longer read.
- `REVALIDATE_SECRET` - Secret token for on-demand ISR revalidation
- `SLACK_WEBHOOK_URL` - Slack webhook for deployment notifications (optional)

Create a `.env.local` file for local development (excluded from git). See [configuration/DEPLOYMENT.md](docs/configuration/DEPLOYMENT.md) for full details.

## Contributing

1. Create a feature branch from `main`
2. Make incremental commits following the project standards in [CLAUDE.md](CLAUDE.md)
3. Write tests for new functionality
4. Update documentation as needed
5. Open a pull request

### Commit Standards

- Use co-authoring: `Co-Authored-By: Claude <noreply@anthropic.com>`
- Keep commits small and focused
- Update documentation in the same commit as code changes
- Run tests before committing anything that changes source; a text-only staged set skips them (see `docs/configuration/build-and-test.md`)

## License

MIT License

Copyright (c) 2026 Chris Reynolds

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

### Third-Party Dependencies

This project uses the following open-source dependencies:

#### Core Framework
- **[Next.js](https://github.com/vercel/next.js)** - MIT License - [Vercel](https://vercel.com)
- **[React](https://github.com/facebook/react)** - MIT License - [Meta Platforms, Inc.](https://opensource.fb.com)
- **[TypeScript](https://github.com/microsoft/TypeScript)** - Apache-2.0 License - [Microsoft](https://www.typescriptlang.org)

#### WordPress Integration
- **[Zod](https://github.com/colinhacks/zod)** - MIT License - [Colin McDonnell](https://github.com/colinhacks)
- **[DOMPurify](https://github.com/cure53/DOMPurify)** - Apache-2.0/MPL-2.0 License - [Cure53](https://cure53.de)
- **[html-react-parser](https://github.com/remarkablemark/html-react-parser)** - MIT License - [remarkablemark](https://github.com/remarkablemark)

#### Utilities
- **[date-fns](https://github.com/date-fns/date-fns)** - MIT License - [Sasha Koss](https://github.com/kossnocorp) and [Lesha Koss](https://github.com/leshakoss)
- **[Sharp](https://github.com/lovell/sharp)** - Apache-2.0 License - [Lovell Fuller](https://github.com/lovell)

#### Testing
- **[Vitest](https://github.com/vitest-dev/vitest)** - MIT License - [Anthony Fu](https://github.com/antfu) and contributors
- **[Playwright](https://github.com/microsoft/playwright)** - Apache-2.0 License - [Microsoft](https://playwright.dev)
- **[MSW (Mock Service Worker)](https://github.com/mswjs/msw)** - MIT License - [Artem Zakharchenko](https://github.com/kettanaito)
- **[Testing Library](https://github.com/testing-library)** - MIT License - [Kent C. Dodds](https://github.com/kentcdodds) and contributors

#### Build Tools
- **[Tailwind CSS](https://github.com/tailwindlabs/tailwindcss)** - MIT License - [Tailwind Labs](https://tailwindcss.com)
- **[ESLint](https://github.com/eslint/eslint)** - MIT License - [OpenJS Foundation](https://openjsf.org)

For complete dependency information, see [package.json](package.json).

## Resources

- [Next.js Documentation](https://nextjs.org/docs)
- [WordPress REST API Handbook](https://developer.wordpress.org/rest-api/)
- [Pantheon Next.js Docs](https://docs.pantheon.io/nextjs)
- [jazzsequence.com](https://jazzsequence.com)

