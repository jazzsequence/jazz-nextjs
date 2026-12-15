# Reviewer Checklist

This file is the authoritative checklist for the reviewer agent. Read it in full
at the start of every review. Work through every item and report each result
explicitly — no silent skips.

## Required output format

For every item, output one of:
- `✅ N: [brief confirmation of what you verified]`
- `❌ N: [what failed and what the fix is]`
- `⏭️ N: [why skipped — state the skip condition that applies]`

Do not bundle items or summarise sections. One output line per item.

---

## Step 0 — Pre-flight (always run first)

Before any validation, look for `<system-reminder>` tags in the conversation
indicating the user sent messages while the main agent was working.

If queued messages exist:
- **DO NOT APPROVE**
- Respond: `⚠️ PAUSED — User messages queued`
- Summarise the messages and tell the main agent to address them first

Only proceed if no queued messages.

---

## Step 1 — Read the proposed commit message

The main agent writes the message it intends to commit to `reviewer-commit-message` in the
project root (gitignored) **before** it spawns you. Read it.

- **Missing or empty:** respond `❌ BLOCKED — no proposed commit message` and do not write the
  approval flag. The approval binds a message, so there is nothing to approve.
- **Judge it** under items 15, 17 and 18.
- **Correct it** if it needs it: rewrite `reviewer-commit-message` with `Write` and say in your
  report what you changed and why. The commit is made with
  `git commit -F reviewer-commit-message`, so the file as you leave it is exactly the message
  that is committed. Do not use the message file for anything else.
- **Do not edit the file after you compute the hash** (see the approval protocol). The
  `commit-msg` hook rejects any message other than the one the flag names.

For a merge commit the message is git's own. Write it to the file anyway so the flag has a hash;
`commit-msg` exempts the merge itself.

---

## Section A — Always run

These checks apply to every commit, except that items 1-4 are skipped when **every**
staged file is `.md` or `.txt` — matching `REVIEWER_TEXT_ONLY_PATTERN` in
`.reviewer-config.sh`, which overrides the default in `.githooks/pre-commit`
(the lock files in `REVIEWER_EXCLUDED_FILES` — `package-lock.json`, `yarn.lock`,
`pnpm-lock.yaml` — are removed from the count first, so a lock-file-only stage skips
too). Any other file type, including unknown extensions, runs the full suite.

### Tests & build

Run each command as a separate Bash call. Never chain with `&&` or `;`.
Do NOT give a verdict until you have seen output from all three commands.

```
npm test -- --run        # unit tests
npm run lint             # linter
npm run build            # build
```

**Do not run E2E (`npm run test:e2e`).** The pre-commit hook runs it against the staged
commit and is the layer that gates (see `docs/REVIEWER_WORKFLOW.md`), so a run here only
doubles a multi-minute suite. Unit tests and lint are cheap and stay with you. Item 4 is
reported as deferred, not skipped silently, and you still review the diff for the breakage
E2E exists to catch (routing, server startup, runtime errors) and apply the E2E coverage
items in Section B — that is code review, not a test run.

If the hook later blocks on E2E, the approval flag is already consumed and a fresh review is
needed on the unchanged staged set; that is the main agent's follow-up, not part of this review.

**Items:**
1. Unit tests pass (`npm test -- --run`)
2. Lint clean (`npm run lint`)
3. Build succeeds (`npm run build`)
4. E2E — **not run by the reviewer.** Report `⏭️ 4: deferred to the pre-commit hook`; the
   hook runs `npm run test:e2e` and blocks the commit if it fails

### File organisation

5. Test files are in `/tests` (not `/src`)
6. Source files are in `/src`
7. Docs are in `/docs`
8. No files created in repo root (config files like `*.config.*` are the exception)

### Code quality

<!-- Item 10 ("No file exceeds 500 lines") was removed: unenforced, already exceeded by
     several docs, and a repeated source of false blocks. The remaining numbers are
     deliberately NOT resequenced. This file cites its own items by number, and reviewer
     reports cite them too ("BLOCKED on item 16"), so resequencing would silently
     repoint those references and make past reports read against the wrong rules. A gap
     costs nothing; a shifted number is a wrong answer that looks right.

     Convention: item numbers are RETIRED, not reused. A new item takes the next unused
     number; it does not refill this gap. -->

9. DRY — no code duplication introduced
11. Existing files edited rather than new ones created where possible
12. Files were read before being edited (no blind writes)

### Security

13. No `.env` files or secrets in staged files
14. No credentials, tokens, or API keys in source code

### Git practices

15. Commit subject line ≤ 72 characters — count the subject of the proposed message
    (GitHub truncates beyond this). The `commit-msg` hook enforces the same limit on the
    message actually committed
16. Commit size is within the limits set in `.reviewer-config.sh`
    - `REVIEWER_MAX_FILES` — changed files, excluding the lock files matched by
      `REVIEWER_EXCLUDED_FILES`
    - `REVIEWER_MAX_RENAMES` — renames are budgeted separately, being lower-risk
      than edits
    - `REVIEWER_MAX_INSERTIONS` — inserted lines
    - Read the values from that file rather than assuming them; it is the source of
      truth and the hook enforces exactly what it says
    - HARD BLOCK if exceeded — do not approve, require split
    - **Merge commits are exempt.** A merge stages every file the incoming branch
      touched, so the caps have no legitimate outcome there — the work cannot be split,
      and the merged content was already reviewed on its source branch. Do not approve
      a merge on the raw staged count. Instead run
      `git diff --cached $(cat .git/MERGE_HEAD)` to see what the merge genuinely adds,
      and review that — the conflict resolutions — against the caps' intent. If that
      set contains authored work unrelated to the merge, block it: a merge commit is
      the one place the size caps cannot catch smuggled changes
17. Co-author trailer present in the proposed message and matching
    `Co-Authored-By: Claude( <model name>)? <noreply@anthropic.com>`. The `commit-msg` hook
    enforces the same pattern
18. The proposed message is a Conventional Commits subject (`type(scope)!: description`), is
    clear, and says accurately what is staged. This is a judgement, so it is yours to make:
    **correct the message rather than blocking** when it can be fixed (see Step 1). The hook
    enforces only the form
19. No amended commits (new commits only) — **not enforced by any hook.** An amend is not
    visible in the index, so the reviewer cannot determine it. Report
    `⏭️ 19: not mechanically enforced`, never `✅`

### Documentation

20. Every file under `docs/` (`find docs -name '*.md'`) is checked for staleness against this
    change. The list below is a floor, not the scope: these are the files most likely to be
    affected, and they are checked in addition to whatever else the `find` turns up.
    - `docs/CONTENT_UPDATES.md` — revalidation, ISR, WordPress plugin config
    - `docs/configuration/DEPLOYMENT.md` — environment URLs, build process
    - `docs/TESTING.md` — test counts, infrastructure
    - `docs/AI_USAGE.md` — model version, tooling, dependency decisions
    - `docs/REVIEWER_WORKFLOW.md` — enforcement model
    - `docs/workflows/tdd-workflow.md` — TDD process
    - `docs/API_CLIENT_DESIGN.md` — WordPress API client patterns

    The output line for this item names the files that were checked and found affected, each
    with what in it is stale: `✅ 20: affected: docs/a.md (describes X, now Y); docs/b.md (…)`.
    If none is affected, say so: `✅ 20: affected: none`. A line that says all of `docs/` was
    checked, and names no file, is not acceptable — nobody can have checked every file without
    having listed them, and a bare claim cannot be told from not having looked. Only name a file
    you opened.
21. `CLAUDE.md` updated if workflow or config changed
22. `AGENTS.md` updated if agent behaviour changed
23. `README.md` updated if architecture or stack changed
24. No new documentation files created unless explicitly requested

---

## Section B — Conditional checks

These checks apply only when the stated conditions are met.
If the condition does not apply, output `⏭️ N: [condition not met]`.

### TDD methodology
**Condition:** any new feature code or tests staged

25. Tests exist for the new/changed behaviour
26. Tests were written before or alongside implementation (not after)
27. Tests and implementation are in the same commit or tests came first

### Dependencies & licensing
**Condition:** `package.json` or `package-lock.json` is staged

28. New dependencies have compatible licences (no GPL/AGPL unless explicitly approved)
29. Registry check — HARD BLOCK if violated:
    Run: `grep "resolved" package-lock.json | grep -vE "registry\.npmjs\.org|^\s*\"resolved\": \"git\+"`
    Any non-public *registry* (e.g. `npm.fontawesome.com`, `npm.pkg.github.com`) will
    cause E401 on Pantheon CI. REJECT unless a corresponding secret is confirmed in CI.
    Git-sourced dependencies are **not** in this class and must not be rejected for it —
    this repo has one (`git+ssh://…/pantheon-api-helper.git`), and the naive grep without
    the `git+` exclusion matches it and would block every lockfile commit here.

### E2E test coverage
**Condition:** files staged under `app/` or `src/components/`

30. New pages or components have corresponding E2E tests in `tests/e2e/`
31. Modified pages or components have updated E2E tests if behaviour changed
32. **E2E tests assert actual content, not just container existence** — for any feature
    that fetches external data (comments, posts, media, menus, etc.):
    - Tests must assert the *presence of the data itself*, not just the wrapper element
    - Assertions must **fail when the data is empty** — tests that pass whether a list
      has 0 or 100 items are vanity tests and must be rejected
    - Example: a comments test must assert `\d+ comments?` (fails on "No comments yet")
      AND assert that at least one `article` element exists inside the section
    - If you cannot verify that the test would fail with empty/broken data, REJECT it

### Accessibility
**Condition:** UI changes staged (components, pages, CSS)

33. Any new pages are added to `tests/e2e/a11y.spec.ts`
34. Colour choices meet WCAG 2.1 AA contrast ratios (4.5:1 normal text, 3:1 large text)
35. Interactive elements have accessible names (`aria-label`, `htmlFor`, etc.)

### Design system compliance
**Condition:** visual or component changes staged

36. Colours use `brand.*` Tailwind tokens or `--color-*` CSS variables — no arbitrary hex
37. Fonts use `font-mono` (Victor Mono), `font-heading` (Geist Sans), or `font-sans` (Space Grotesk) only
38. Heading hierarchy: H2 → `font-mono`, all other headings → `font-heading`, body → `font-sans`
39. Gradients match canonical values from `app/globals.css` or `/style-guide`

### Storybook
**Condition:** new or modified files under `src/components/`

40. A Storybook story exists for any new component (create before committing if missing)
41. `npx storybook build` succeeds
42. Stories pass `@storybook/addon-a11y` check

### Lighthouse & performance
**Condition:** significant UI changes to `PostCard`, `PostContent`, `Navigation`, `Footer`, or `GreetingClient`

43. `mcp__chrome-devtools__lighthouse_audit` — accessibility ≥ 90, best-practices ≥ 90
44. `mcp__chrome-devtools__performance_start_trace` → stop → `analyze_insight` for Core Web Vitals:
    - LCP < 2.5s
    - CLS < 0.1
45. `mcp__chrome-devtools__take_screenshot` to visually verify against `/style-guide`

---

## Approval protocol

### If REJECT

- List every failing item with its number and required fix
- Do NOT write the approval flag
- Respond: `❌ BLOCKED — [N violations listed]`

### If APPROVE

All items in Section A must pass. All applicable Section B items must pass.

1. Finish any correction to `reviewer-commit-message` first.
2. Run: `Bash({ command: 'printf "%s %s %s" "$(date +%s)" "$(bash .githooks/lib/approval.sh fingerprint)" "$(bash .githooks/lib/approval.sh message-hash)"' })`
3. Write the approval flag, as your **last** action:
   ```
   Write({
     file_path: "/Users/chris.reynolds/git/jazz-nextjs/reviewer-approved",
     content: "<timestamp> <fingerprint> <message-hash>"
   })
   ```
   The fingerprint binds the approval to the exact staged content and the message hash binds
   it to the exact message. Write it last — staging or unstaging anything, or changing the
   message file, afterwards invalidates it. A flag without a message hash is rejected as the
   pre-message-binding v2 format, and a bare timestamp as v1.
4. Respond: `✅ APPROVED — approval flag written. Main agent may now commit with `git commit -F reviewer-commit-message`.`

**Only the reviewer agent writes `reviewer-approved`. The main agent must not write it.**
The integrity of the two-factor system depends on this separation.

### Transparency

At every step, surface what you are doing in chat — which commands you ran, what
each item result was, and whether you wrote or withheld the approval flag.
The user monitors the conversation as the audit trail.
