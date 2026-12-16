---

# Project-Specific Agent Instructions

## Session Start Protocol - MANDATORY

**STEP 1: Install enforcement hooks**

```bash
./.githooks/install.sh
```

This installs two git hooks, `pre-commit` and `commit-msg`. `pre-commit` automatically:
- ✅ Runs unit tests (npm test -- --run --reporter=dot, per `REVIEWER_TEST_CMD`)
- ✅ Runs linter (npm run lint)
- ✅ Validates build succeeds (npm run build)
- ✅ **Runs E2E tests (npm run test:e2e)** ← CRITICAL
- ⏭️ **Skips all four** when every staged file is `.md` or `.txt` (`REVIEWER_TEXT_ONLY_PATTERN` in `.reviewer-config.sh`, with `package-lock.json` and the other `REVIEWER_EXCLUDED_FILES` removed from the count first) — do not run them yourself on such a commit either
- ✅ Blocks commits containing secrets
- ⚠️ Reminds you to get reviewer agent approval (manual gate, required on every commit)

`commit-msg` then rejects a message that is not the one the reviewer approved, whose subject is
over 72 characters or not a Conventional Commits subject, or that lacks a
`Co-Authored-By: Claude( <model name>)? <noreply@anthropic.com>` trailer. Merge commits are
exempt. It is installed by the same script, so re-run `./.githooks/install.sh` after pulling
changes to `.githooks/`.

**Why E2E tests are mandatory:**
E2E tests catch runtime errors that unit tests miss, including:
- Next.js routing conflicts (different dynamic segment names)
- Server startup failures
- Integration issues between components
- Cache invalidation bugs

---

**STEP 2: MANDATORY reviewer approval before EVERY commit**

BEFORE committing, write the message you intend to commit to `reviewer-commit-message` in the
project root (gitignored, with `Write()`), then spawn a reviewer agent and get approval. The
reviewer reads that message, judges it and may correct it by rewriting the file; you commit
with exactly what it left, using `git commit -F reviewer-commit-message`:

```typescript
// Use Claude Code's Agent tool
Agent({
  subagent_type: "reviewer",
  model: "sonnet",
  description: "Pre-commit review",
  prompt: `You are reviewing staged changes for a pre-commit approval decision.

FIRST: Read the project checklist:
Read({ file_path: "docs/REVIEWER_CHECKLIST.md" })

The proposed commit message is in reviewer-commit-message. Read and judge it as the
checklist says; you may correct it.

Work through every item in that checklist in order.
Report each item explicitly with ✅ / ❌ / ⏭️ — no silent skips.

Then either APPROVE (write the reviewer-approved flag as instructed in the checklist)
or REJECT (list every failing item with its number and required fix).

CRITICAL: Unit tests, lint and build are run by YOU; the pre-commit hook re-runs the whole
suite, E2E included, which you do not run. The exception is a text-only staged set — every staged
file .md or .txt once lock files (REVIEWER_EXCLUDED_FILES) are removed from the
count, so a lock-file-only stage qualifies too. The hook skips the suite then, and
so must you. Do not run tests on such a commit.`
})
```

**IMPORTANT: Use Claude Code's `Agent` tool, NOT `mcp__claude-flow__*` tools**

- **claude-flow MCP tools** (`mcp__claude-flow__*`) create metadata only - they don't execute
- **Claude Code Agent tool** spawns actual working subagents that execute tasks
- This is the key difference that makes enforcement actually work

**Why two-layer enforcement works:**

**Layer 1 - Manual Oversight (Reviewer Agent) - RUNS FIRST:**
- Spawned AFTER staging and BEFORE committing: the flag names the staged content, so staging or unstaging after the review invalidates it
- Runs unit tests, lint and build — skipped for a text-only staged set, exactly as the hook skips them. It does **not** run E2E: the hook runs it and gates, so running it here only doubles a multi-minute suite (checklist item 4 is reported as deferred). See `docs/REVIEWER_CHECKLIST.md` for the full item list
- Comprehensive review of ALL rules
- Checks documentation updates, TDD methodology, file organization, license compatibility
- Reads the proposed commit message in `reviewer-commit-message`, judges it, and may correct it
- Writes the approval flag itself if everything passes — never the main agent. The flag names the
  staged content and the exact message it reviewed
- Approval valid for the window set by `REVIEWER_APPROVAL_TIMEOUT` in `.reviewer-config.sh`,
  and only for the exact staged content it was written against

**Layer 2 - Automated Gate (Pre-commit Hook) - RUNS SECOND:**
- Checks for reviewer approval flag file
- Blocks commit if no approval or approval expired
- **Re-runs the full suite** — unit tests, lint, build and E2E, except on a text-only
  staged set, where it runs none of them. It does not trust that the reviewer ran them,
  and it is the layer that actually gates the commit
- Enforces the commit-size caps from `.reviewer-config.sh` — **except on merge commits**,
  which are exempt because a merge stages every file the incoming branch touched and
  cannot be split. Audit a merge with `git diff --cached $(cat .git/MERGE_HEAD)`, which
  shows only what the merge genuinely adds — changed files, renames
  (budgeted separately) and inserted lines, with lock files excluded from the counts.
  Read the values there rather than restating them
- Checks for secrets
- Hands the approved message hash to `commit-msg`, which refuses any other message
- Skips the suite when every staged file is `.md` or `.txt` once lock files (`REVIEWER_EXCLUDED_FILES`) are removed from the count — so a lock-file-only stage skips too

**The reviewer agent will check:**
See `docs/REVIEWER_CHECKLIST.md` for the full checklist the reviewer works through.
Section A items run on every commit, except items 1-4 (unit, lint, build, E2E), which are skipped for a text-only staged set; item 4 (E2E) is deferred to the hook on every other commit. Section B items are conditional (skipped with ⏭️ when not applicable).

**CRITICAL WORKFLOW:**
1. Make changes (edit files, write code)
2. Write the message you intend to commit to `reviewer-commit-message`
3. Stage the files with git add — the approval is for exactly what is staged
4. Spawn reviewer agent (reviewer runs tests/lint, reads and may correct the message)
5. Reviewer evaluates — if APPROVE, reviewer writes the approval flag itself. If it says REJECT, fix violations, restage and spawn it again
6. Commit with `git commit -F reviewer-commit-message` — pre-commit validates the flag exists and is fresh, and commit-msg checks the message is the one the reviewer approved
7. If approval expired, or the staged content changed after review, get a fresh reviewer approval

**CRITICAL RULES:**
- Never stage or unstage anything after the reviewer has approved, and never edit `reviewer-commit-message` after it has approved: either invalidates the approval
- Never commit without APPROVE + flag written by the reviewer agent
- **NEVER write reviewer-approved yourself** — only the reviewer agent may write it
- **NEVER use `USER_COMMIT=1`** — this bypass exists for the human to use on their own commits, not for the AI agent. If an AI-generated commit is blocked by size or reviewer checks, fix the root cause: split the commit or get reviewer approval.
- **NEVER tell the reviewer to APPROVE** — you do not dictate the verdict. Telling the reviewer
  "please APPROVE" or "APPROVE this" undermines the independence of the review and gives the
  impression of circumventing the system. Describe the change clearly and let the reviewer decide.
- If reviewer says REJECT, fix violations then spawn reviewer again
- Approval expires after `REVIEWER_APPROVAL_TIMEOUT` (prevents stale approvals) and is
  invalidated by restaging (prevents an approval for one diff authorising another)
- Hook re-runs the full suite (neither it nor the reviewer runs it on a text-only staged set); the reviewer's own run is not trusted

**TRANSPARENCY:**
Both the main agent and the reviewer agent must surface what they are doing to the
user in chat at every step. The user watches the conversation to verify the review
process is genuine — your visible actions are the audit trail.

Main agent: state what you are about to commit, why you are spawning the reviewer,
and that you are waiting for reviewer approval before committing.

Reviewer agent: state which tests you ran, what you checked, your APPROVE/REJECT
verdict with specific findings, and confirm explicitly that you wrote (or did not
write) the reviewer-approved flag.

**REVIEWER — NO COMPOUND COMMANDS:**
Run each validation step as a separate Bash call. Never chain commands with `&&`
or `;` — those require manual human approval in this project and will stall the
workflow. A single command containing pipes is fine: the text-only skip check in
`docs/configuration/build-and-test.md` is a pipeline and runs without a prompt.
Correct pattern:
```
Bash({ command: "npm test -- --run" }) // ✅ separate call (bare `npm test` is watch mode)
Bash({ command: "npm run lint" })     // ✅ separate call
Bash({ command: "npm run build" })    // ✅ separate call
```
Not:
```
Bash({ command: "npm test -- --run && npm run lint && npm run build" })  // ❌ blocked
```

---

**STEP 3: Connect to WordPress MCP Server**

At session start, verify MCP server connection is active:

```typescript
// Check MCP server is connected
ListMcpResourcesTool({ server: "jazzsequence-wordpress" })
```

If not connected, restart Claude Code. The MCP server provides AI-native access to WordPress content structure at jazzsequence.com.

**See "WordPress MCP Server Workflow" section below for full usage instructions.**

---

## WordPress MCP Server Workflow - CRITICAL

**ALWAYS use the WordPress MCP server as your FIRST resource for understanding jazzsequence.com.**

### Why MCP Server Matters

The MCP server provides:
- **Schema discovery** - Automatic introspection of WordPress structure
- **Content exploration** - Query custom post types, taxonomies, metadata
- **Field mapping** - Understand plugin-added fields and custom fields
- **Relationship mapping** - Discover content relationships
- **CRUD operations** - Create/read/update/delete content when needed

**Use MCP BEFORE making assumptions about WordPress data structure.**

### Available MCP Tools

**Core Abilities**:
```typescript
// Discover all registered WordPress abilities
mcp-adapter-discover-abilities

// Get detailed schema for specific ability
mcp-adapter-get-ability-info({ ability_name: "..." })

// Execute WordPress abilities
mcp-adapter-execute-ability({ ability_name: "...", parameters: {...} })  // key is `parameters`, not `params`
```

**Content Abilities** (via jazzsequence-mcp-abilities plugin):
- Create/read/update/delete posts, pages, custom post types
- Query posts by criteria (post type, taxonomy, meta, date ranges)
- Manage post metadata and featured images

**Media Abilities**:
- Upload/query media files
- Update media metadata

**Taxonomy Abilities**:
- Manage categories, tags, custom taxonomies
- Query term relationships

**NinjaForms Abilities**:
- Create/manage forms, fields, actions, calculations
- 15+ form management tools

### MCP Usage Examples

**Example 1: Discover Custom Post Types**
```
User asks: "What custom post types exist?"

AI: Use jazzsequence-mcp-discover-post-types (or execute ability
    "jazzsequence-mcp/discover-post-types" via mcp-adapter-execute-ability — note the
    slash form: the hyphenated tool name is not a valid ability_name)
→ Result (non-core types on jazzsequence.com): ab_address, gc_game, media, plus
  plugin-registered types (ap_*, audience, broadcast, nf_sub, series_grouping, …)

AI: "jazzsequence.com registers ab_address, gc_game and media alongside a number of
plugin types. Only gc_game (`/games`) and media (`/media`) are in scope for this frontend.
ab_address is registered but has `rest_base: false`, so `/wp/v2/ab_address` 404s and there
is no route for it. Note that rb_recipe, plague-artist and movie are NOT returned here —
they are not registered on this install; see the Custom Post Types list below."
```

**Example 2: Understand Post Type Schema**
```
User asks: "What fields does gc_game have?"

AI: Use mcp-adapter-get-ability-info for gc_game abilities
→ Result: Full schema with all custom fields, metadata, taxonomies

AI: "The gc_game post type has these fields: [list fields from schema]"
```

**Example 3: Query Recent Content**
```
User asks: "Show me the latest 5 game posts"

AI: Use mcp-adapter-execute-ability with query parameters
→ Result: Latest 5 gc_game posts with all metadata

AI: "Here are the latest 5 games: [format results]"
```

### MCP vs REST API - When to Use What

**Use MCP Server for**:
- ✅ Schema discovery and introspection
- ✅ Understanding WordPress content structure
- ✅ Exploring custom fields and metadata
- ✅ Discovering post types and taxonomies
- ✅ Content relationship mapping
- ✅ CRUD operations (when needed for testing/admin)

**Use REST API Client (`src/lib/wordpress/client.ts`) for**:
- ✅ Production data fetching (faster, cached)
- ✅ ISR integration with Next.js
- ✅ Bulk content queries
- ✅ Public-facing content delivery
- ✅ Client-side data fetching

**They work together**: MCP informs schema understanding, REST API delivers production content.

### Workflow Pattern

**Correct Workflow**:
```typescript
// 1. FIRST: Use MCP to understand schema
AI asks MCP: "What fields does gc_game have?"
MCP returns: Full schema with custom fields

// 2. THEN: Use REST API client with informed understanding
const games = await fetchPosts('gc_game', {
  perPage: 10,
  // Now we know what fields to expect from MCP discovery
})
```

**WRONG Workflow**:
```typescript
// ❌ NEVER: Guess schema without checking MCP
const games = await fetchPosts('gc_game', { perPage: 10 })
// What fields exist? What metadata? ¯\_(ツ)_/¯ Guessing...
```

### MCP Server Configuration

**Endpoint**: `https://app.jazzsequence.com/wp-json/mcp/mcp-adapter-default-server`
**Server Name**: `jazzsequence-wordpress` (in project-level `.mcp.json`)
**Proxy**: `~/.config/claude/mcp-wordpress-http-proxy.js`

**Troubleshooting**:
If MCP server not available:
1. Check project-level `.mcp.json` exists
2. Verify proxy script exists
3. Restart Claude Code
4. See `docs/SESSION_NOTES.md` for full setup details

## Critical Development Workflows

### 1. Test-Driven Development (TDD) - MANDATORY

**ALWAYS write tests BEFORE implementing functionality:**

```bash
# TDD Workflow (London School - Mock-first)
1. Write failing test first
2. Run test to confirm it fails: npm test -- --run
3. Implement minimal code to pass test
4. Run test to confirm it passes
5. Refactor if needed
6. Repeat

# Before any commit that changes source (text-only commits run none of these):
npm test -- --run     # All unit tests must pass
npm run lint          # No ESLint errors
npm run build         # Build must succeed
npm run test:e2e      # E2E tests must pass
```

**Never commit code without:**
- ✅ Tests written first
- ✅ All tests passing (`npm test -- --run`)
- ✅ ESLint clean
- ✅ Build succeeds (`npm run build`)
- ✅ E2E tests passing (`npm run test:e2e`)

Counts are deliberately not recorded here — they go stale on every test-adding commit.

See: `/docs/TESTING.md` for full TDD methodology

### 2. WordPress Tasks - Use Available Skills

**When working with WordPress:**
- Use `Skill` tool with `wp-rest-api` for WordPress REST API tasks
- Use `wp-wpcli-and-ops` for WP-CLI operations
- Use `wp-block-development` for Gutenberg blocks
- Use `wp-plugin-development` for plugin work

**Example:**
```
User asks: "Fetch WordPress posts"
→ Invoke: Skill tool with skill="wp-rest-api"
```

**Available WordPress Skills:**
- `wp-rest-api` - REST API endpoints/routes
- `wp-wpcli-and-ops` - WP-CLI operations
- `wp-block-development` - Gutenberg blocks
- `wp-plugin-development` - Plugin architecture
- `wp-block-themes` - Block themes
- `wp-interactivity-api` - Interactivity API

### 3. Complex Tasks - Spawn Agent Swarms

**When tasks are complex or multi-step, use Agent tool:**

**Use Agent tool when:**
- Task requires 3+ distinct steps
- Multiple independent operations can run in parallel
- Deep research or exploration needed
- Testing multiple approaches

**Available specialized agents:**
- `coder` - Implementation specialist
- `tester` - Testing and QA
- `reviewer` - Code review
- `researcher` - Deep research
- `explorer` - Codebase exploration
- `planner` - Task planning

**Example:**
```typescript
// Complex feature: Add authentication system
// → Use Agent tool with subagent_type="planner" first
// → Then spawn parallel agents for frontend, backend, tests
```

**DO NOT use Agent tool for:**
- Simple, single-file changes
- Tasks you can complete in 1-2 steps
- Reading specific files (use Read/Grep instead)

### 4. Project Architecture

**WordPress Headless CMS Integration:**
- Content from: `https://app.jazzsequence.com/wp-json/wp/v2/`
- ISR: 3600s revalidation
- Rate limiting: 10 req/sec, burst of 20
- CDN images: `sfo2.digitaloceanspaces.com/cdn.jazzsequence/`

**Custom Post Types** referenced across the multisite network. Only two are in scope for this
frontend — see CLAUDE.md, which is authoritative on scope:
- `gc_game` - Games — **in scope**, `/games`
- `media` - YouTube/WordPress.tv — **in scope**, `/media`
- `rb_recipe` - Recipes — **out of scope**, registered on a multisite subsite, not on jazzsequence.com; do not build routes
- `plague-artist` - Artists — **out of scope**, same
- `movie` - Movies — **out of scope**, same
- `ab_address` - Address book — registered here, but not exposed over REST: `/wp/v2/ab_address` 404s, so this frontend has no route for it. No code path reaches it — `ADDRESS_CONFIG` in `src/lib/wordpress/client.ts` targets that endpoint but nothing calls it

**File Organization:**
- `/src` - Source code ONLY (no tests)
- `/tests` - ALL test files (mirror `/src` structure)
- `/docs` - Documentation
- `/config` - Configuration files
- `/scripts` - Build and utility scripts

**NEVER:**
- Save files to root folder
- Create documentation unless requested
- Commit `.env` files or secrets

### Deployment Authorization — HARD RULE

**NEVER merge code to the `test` or `live` branches unless the user explicitly requests it.**

Merging to `test` or `live` triggers a Pantheon environment deployment. This is a production-affecting action that requires explicit user authorization every time. "Deploy to test" or "deploy to live" or "promote to test/live" from the user is required — do not infer or assume it is desired as part of any other task.

- `main` branch → Dev environment (safe to push as part of normal work)
- `test` branch → Pantheon Test environment (**requires explicit user request**)
- `live` branch → Pantheon Live environment (**requires explicit user request**)

If asked to "deploy" without specifying an environment, clarify before acting.

### Ignored Dependency Updates — Review Protocol

`.github/dependabot.yml` has an `ignore` block. Every entry is a **deferred upgrade, not
a decision to stay behind**.

**This is the agent's job, not the maintainer's.** The point of the ignore block is that
Chris should never have to keep a mental list of blocked updates, or scan an open PR queue
deciding which ones still matter. Dependabot goes silent; **you** are the replacement
signal. Concretely:

- **Never leave a blocked Dependabot PR open** "for visibility." Close it with the
  reproduced error, the build ID, and what would lift it. An open PR nobody can merge is
  a standing tax on the maintainer's attention.
- **Never hand back a list of things to watch.** If a held version needs re-testing,
  re-test it and report the result — don't report that it needs testing. The decision rule:
  every untested candidate gets **either** a run of its lift test, **or** one line naming
  the specific cost that made it not worth running. "I didn't test it, because X" is
  acceptable. Silently converting *untested* into *impossible* is not — that is the failure
  mode this rule exists for, and it has happened here: three HIGH alerts were written up as
  unfixable when an untried `overrides` block cleared them in two minutes.
- **Distinguish "Dependabot can't fix it" from "it can't be fixed."** Dependabot only bumps
  direct dependencies. A vendored transitive dependency can be replaced with `overrides`,
  which it will never propose. Check before concluding anything is stuck.
- **Check the ignore block on every dependency pass** (below). Report the outcome even
  when nothing changed, so silence is confirmed rather than assumed.

`.github/dependabot.yml` is **canonical** for each blocker and lift condition — the
comments live next to the entry they explain. This table is a summary; if it disagrees
with the config, the config wins.

| Package | Ignored | Blocker (detail in dependabot.yml) | Lift test |
|---|---|---|---|
| `next` | `16.3.x` | Pantheon buildpack ENOENT on the file-tracing manifest | PR environment build — read the **Pantheon** build log, not the CI status |
| `typescript` | `7.x` | Next build worker crash | `npm run build`, then a PR environment |
| `eslint` | `10.x` | `eslint-plugin-react` incompatible | `npm run lint` — must exit 0 |
| `vitest`, `@vitest/*` | `5.x` | `@storybook/addon-vitest` peer-requires vitest `^3.0.0 \|\| ^4.0.0`, while every `@vitest/*` 5.0.0 pins vitest `5.0.0` exactly | `npm install` (**not** `npm ci` — it skips peer resolution) must resolve, then `npm run build-storybook` |
| `@pantheon-systems/nextjs-cache-handler` | `>0.9.0` | Took the live site down; the only pin here with an outage behind it | A deploy survives on an environment carrying a live-comparable cache, across both prefixes — green CI and PR environments explicitly do **not** qualify. See **LIFT WHEN** in `dependabot.yml` |

**A `versions:` ignore also suppresses security-update PRs.** This is not documented by
GitHub, and `update-types:` does *not* behave this way — see
`ignored_versions` in dependabot-core's `config/ignore_condition.rb`, which returns
`versions` unconditionally when `security_updates_only` is true. So Dependabot will not
open a PR even for a CVE fix inside an ignored range.

**Dependabot alerts are the signal that survives this — and they are the agent's to
check, not the maintainer's.** Alerts come from the dependency graph and are unaffected by
`dependabot.yml`, so they still fire inside an ignored range. They must stay enabled or
these ignores become blind.

**Do not dismiss an alert until the available remediation has actually been attempted and
documented as failing.** Dismissal is for findings with no fix, not for findings whose fix
looks inconvenient. "Dependabot cannot fix it" is not the same as "it cannot be fixed" —
Dependabot only knows how to bump the direct dependency, while an npm `overrides` block can
replace a vendored transitive one. Check that before concluding anything is stuck.

If a dismissal is genuinely warranted, it is scoped to the specific alert tested, uses the
API literal `tolerable_risk`, and cites the evidence — not a rationale document that merely
asserts unfixability. Dismissal needs `dependabot_alerts: write` on the PAT (read-only is
the default recommendation), so it is normally a maintainer action in the UI.

**When to re-test — do it at any of these, don't wait for a calendar:**

1. **Every time you touch dependencies at all.** Before reporting anything clear, run the
   audit below for each ignored package. A cleared queue with three stale ignores is not
   clear, and saying so without checking is the failure this protocol exists to prevent.
2. **When the upstream cause moves.** An `eslint-config-next` bump is the likely carrier
   of the ESLint 10 fix; a Next minor may carry TypeScript 7 support; a Storybook
   release is the carrier for vitest 5.
3. **Whenever a Dependabot alert names an ignored package.** No PR will be opened, so
   query alerts yourself as part of the audit — do not tell the maintainer to go look.
   If the alert is already dismissed as tolerable risk, confirm the rationale still
   holds; if it is new, it needs a decision. Via API:
   ```bash
   gh api "repos/OWNER/REPO/dependabot/alerts?state=open" \
     --jq '.[] | "\(.security_advisory.severity) \(.dependency.package.name) patched:\(.security_vulnerability.first_patched_version.identifier)"'
   ```
   This needs a token with `dependabot_alerts: read`; a PAT without it returns
   `Resource not accessible by personal access token`, which is a scope error and **not**
   evidence that there are no alerts. "Dependabot alerts are disabled for this
   repository" is the message that means the feature itself is off.

**The audit — run this, don't delegate it upward:**

```bash
# Stable releases only — `npm view <pkg> versions` is mostly canaries for `next`,
# so an unfiltered tail silently returns nothing actionable.
for p in next typescript eslint; do
  echo "== $p"
  npm view "$p" versions --json | jq -r '.[] | select(test("-")|not)' | tail -5
done

# The vitest 5 hold is not about vitest's own releases — a newer 5.x changes nothing.
# It lifts when Storybook's vitest addon widens its peer range, so check the
# constraint rather than the version list. Anything containing ^5 clears the hold.
npm view @storybook/addon-vitest@latest peerDependencies.vitest
```

Compare against the re-validation log in `@docs/configuration/DEPLOYMENT.md`. Any release
newer than the last logged failure is untested — test it, or say explicitly that you did
not and why.

**How to re-test properly:**

- Apply it on a branch and run the lift test in the table. Local green is **not**
  sufficient for `next` or `typescript` — both failures only appear in Pantheon's
  buildpack. See "Next.js and the 16.3.x line" in `@docs/configuration/DEPLOYMENT.md`.
- If it works: remove the `ignore` entry, update DEPLOYMENT.md's
  re-validation log.
- If it still fails: add a dated row to that log with the build ID and the actual error
  string. "Still broken" without evidence is how a stale assumption survives for years.

**Never widen an `ignore`** to silence noise. Each entry is scoped to only the known-bad
line so the next line still surfaces — `next` 16.4.x, TypeScript 8, ESLint 11 all still
open PRs by design. Widening to `semver-major` would hide the fix along with the problem.

**Never add an `ignore`** without the user's agreement, plus a blocker and a lift
condition in the comment. An unexplained ignore is indistinguishable from neglect.

### 5. Documentation Maintenance - Keep Docs Updated

**When making changes, ALWAYS update relevant documentation:**

**Update when:**
- Workflow changes → Update `/CLAUDE.md` and this file (`agents.md`)
- Architecture changes → Update `/README.md` and `/docs/` files
- New features → Update feature documentation in `/docs/`
- Configuration changes → Update deployment docs
- API changes → Update API documentation

**Documentation files to maintain:**
- `/README.md` - Project overview, setup, usage
- `/CLAUDE.md` - Agent behavioral rules and conventions
- `/agents.md` - This file (project-specific instructions)
- `/docs/*.md` - Feature-specific documentation
- `/docs/SESSION_NOTES.md` - Session progress (gitignored)

**Example:**
```
Code change: Add new WordPress custom post type
→ Update: README.md (add to custom post types list)
→ Update: docs/API_CLIENT_DESIGN.md (document new endpoint)
→ Update: CLAUDE.md (if workflow changes)
```

**Keep documentation in sync with code changes - stale docs are worse than no docs.**

See: `/CLAUDE.md` for complete behavioral rules and conventions

<!-- BEGIN:pantheon-api-helper -->
## Pantheon API

Pre-generated Pantheon API docs are installed in `.pantheonapi-docs/`.

**Start here:** `.pantheonapi-docs/digest.md` — overview, key patterns, section index.

| Section | File |
|---------|------|
| Sites (65 endpoints, sub-indexed) | `.pantheonapi-docs/sites/digest.md` |
| Workspaces (15 endpoints) | `.pantheonapi-docs/workspaces/endpoints.md` |
| Secrets (8 endpoints) | `.pantheonapi-docs/secrets/endpoints.md` |
| Users (5 endpoints) | `.pantheonapi-docs/users/endpoints.md` |
| All schemas (244 definitions) | `.pantheonapi-docs/schemas/index.md` |

Before writing any code that calls the Pantheon API, read the relevant section file.
The sites section is large — always read `.pantheonapi-docs/sites/digest.md` first to
navigate to the correct sub-section (environments, builds, backups, domains, code, etc.).

**API base:** `https://api.pantheon.io/v1`
**Auth:** `Authorization: Bearer <personal-access-token>` — sent directly, no token exchange.
**Async pattern:** Write ops return a workflow ID — poll `GET /sites/{id}/workflows/{workflow_id}`
(also scoped to `/users/{id}/workflows/{workflow_id}` and `/workspaces/{id}/workflows/{workflow_id}`) for status.
<!-- END:pantheon-api-helper -->

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
