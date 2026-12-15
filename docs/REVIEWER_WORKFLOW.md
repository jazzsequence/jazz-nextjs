# Reviewer Agent Workflow

## Overview

Every commit requires reviewer agent approval to ensure code quality and compliance with
project standards.

**Three layers are described below, but only one is reliably enforced.** Layer 2, the git
pre-commit hook, is tracked in this repo, runs the full test suite, and is what actually
gates a commit. Layer 1 is untracked (`.claude/` is gitignored), absent from a fresh
clone, and silently disabled by a registration ending in `|| true` or any exit code but 2.
Layer 3 is **behavioural** — instructions to the agent — not programmatic at all.

Treat that as the honest baseline when reasoning about what this system guarantees. This
file is the authoritative description; `.githooks/pre-commit` is the source of truth if
the two disagree.

---

## Three-Layer Enforcement Model

### Layer 1: PreToolUse Hook (Primary Enforcement)

**Location:** `.claude/settings.json` + `.claude/helpers/hook-handler.cjs`

**Trigger:** Before ANY `Bash` tool execution

**What it does:**
- ✅ Intercepts `git commit` **before** it runs
- ✅ Delegates every flag check to `.githooks/lib/approval.sh` — it validates nothing
     itself, so it cannot disagree with the git hook
- ✅ Blocks if that script cannot be run at all, rather than reporting a pass it did
     not actually verify
- ✅ Uses `peek`, which does not consume the flag — the commit that follows still needs it
- ✅ Allows `USER_COMMIT=1` bypass
- ✅ Surfaces the script's own error messages, so both layers explain a rejection identically

The checks themselves — flag exists, timestamp is a plain integer, age within the
timeout and not future-dated, the fingerprint matches the staged index, and a message hash is
present — live in `reviewer_validate_approval` in `.githooks/lib/approval.sh`, the script both
layers run.

**Implementation:** Layer 1 no longer validates anything itself. It shells out to
`.githooks/lib/approval.sh` — the same file the git hook sources — so the two layers
cannot disagree:

```javascript
// In hook-handler.cjs pre-bash handler
if (cmd.includes('git commit')) {
  var userCommit = process.env.USER_COMMIT === '1';

  if (!userCommit) {
    var libPath = path.join(process.cwd(), '.githooks', 'lib', 'approval.sh');

    if (!fs.existsSync(libPath)) {
      console.error('[BLOCKED] .githooks/lib/approval.sh is missing');
      process.exit(2);
    }

    // `peek`, not `check`: peek does not consume the flag. This runs BEFORE
    // git commit, so consuming here would make the commit fail with
    // "no approval found".
    var result = spawnSync('bash', [libPath, 'peek'], { encoding: 'utf8' });

    // An advisory layer that reports "looks fine" when it could not actually
    // check is worse than one that reports nothing.
    if (result.error || typeof result.status !== 'number') {
      console.error('[BLOCKED] Could not verify reviewer approval');
      process.exit(2);
    }

    if (result.status !== 0) {
      process.stderr.write(result.stdout || '');
      process.exit(2);
    }
  }
}
```

Before this, each layer carried its own copy of the checks in a different language,
and they drifted repeatedly — on leading whitespace, on interior whitespace, on
`parseInt` leniency, and on whether a UTF-8 BOM counts as whitespace. Every drift was
a case where one layer accepted a flag the other rejected. Keeping two
implementations in agreement was manual and kept failing; there is now one.

**Advantages over pre-commit hook:**
- Catches missing approval **before** git commit starts
- Faster feedback (no git operations initiated)
- Provides clearer, more actionable error messages
- Would catch a `--no-verify` bypass, *if* it is live — see the caveats below; this layer
  is disabled entirely by a registration ending in `|| true`, and by any exit code but 2

### Layer 2: Pre-commit Hook (the layer that actually gates)

**Location:** `.git/hooks/pre-commit`

**Trigger:** After `git commit` starts, before commit is finalized

**What it does** (five checks, in order, then a hand-off — read `.githooks/pre-commit`, not
this list, if they disagree):
- ✅ Discards any recorded message approval left by an earlier attempt, before anything else
- ✅ Re-validates the approval flag, and **deletes it immediately** (single-use). Note it
  is deleted in check 1, so a later failure means a fresh review is required.
- ✅ Checks commit size (AI commits only) against `REVIEWER_MAX_FILES`, `REVIEWER_MAX_RENAMES`
  and `REVIEWER_MAX_INSERTIONS` in `.reviewer-config.sh` — read the values there rather than
  from this page. The lock files in `REVIEWER_EXCLUDED_FILES` are left out of every one of
  those counts.
- ✅ **Runs the full suite** — `npm test -- --run`, `npm run lint`, `npm run build`,
  `npm run test:e2e`. Skipped when every staged file is `.md` or `.txt` once lock files
  (`REVIEWER_EXCLUDED_FILES`) are removed from the count — a lock-file-only stage skips too.
- ✅ Checks for secrets in staged files
- ✅ Prints an advisory reminder about reviewer oversight (no prompt — nothing reads stdin)
- ✅ As its last step, once every check has passed, records the approved message hash for
  `commit-msg` (see the commit-msg section below). It cannot compare the message itself,
  because git has not written it yet

**Why both layers:**
- Layer 2 is the real gate: it is tracked in git, reviewable, and runs the suite
- Layer 1 is faster feedback, but is untracked and easily disabled without anyone noticing
- Layer 2 cleans up the approval flag
- Layer 2 checks secrets (different concern)

### Commit-message hook (runs after Layer 2)

**Location:** `.git/hooks/commit-msg`, installed from `.githooks/commit-msg`

**Why it exists:** git has not written the message when pre-commit runs, so pre-commit cannot
see it. The reviewer can, because the main agent writes the proposed message to
`reviewer-commit-message` before the review. The reviewer judges it, may correct it, and its
flag carries the message's hash. pre-commit cannot compare that hash, so it records it, as its
last step, in a one-shot file under the git dir (`reviewer-approved-message`). commit-msg
compares the message about to be committed against it.

**What it does** (read `.githooks/commit-msg` and `.githooks/lib/approval.sh`, not this list,
if they disagree):
- ✅ Rejects any message other than the one the reviewer approved. The hash is taken after
  `git stripspace`, so whitespace git normalises away does not matter, but `#` lines do
- ✅ Spends the recorded approval on first read, whatever the outcome, so one approval covers
  one commit attempt. A rejected message goes back through review
- ✅ Rejects an approval that has expired or was recorded for different staged content
- ✅ Subject line no longer than 72 characters, counted in characters rather than bytes
- ✅ Subject is a Conventional Commits subject
- ✅ `Co-Authored-By: Claude( <model name>)? <noreply@anthropic.com>` trailer present
- ✅ Reports every violation at once, then rejects the commit
- ✅ Stops with an error if `.githooks/lib/approval.sh` is missing, rather than skipping the
  check, so a broken install is not a bypass

pre-commit also discards any recorded approval left by an earlier attempt before it does
anything else, so a stale one never carries over. A commit that fails after pre-commit has
spent the flag costs a fresh review.

**Committing:** `git commit -F reviewer-commit-message`, so the bytes committed are the bytes
reviewed. `-m` with the same text also passes. `git commit -e -F` is rejected unless the edited text is
byte-identical to the reviewed message, which the `#` lines in the editor's template prevent in
the normal case.

**What it does not cover:**
- Merge commits are exempt, detected by `MERGE_HEAD` and never by subject text. The merge's
  message is git's own, so there is no reviewed message to compare; the hook discards the
  recorded approval for it. `git revert` never runs `commit-msg`, so reverts are not checked.
- `USER_COMMIT=1` skips it, as it does `pre-commit`; `git commit --no-verify` skips it too.
- It is not a defence against an agent that deliberately writes under `.git/`. The recorded
  approval and `MERGE_HEAD` are ordinary files, the same trust boundary as the flag file and
  the hooks themselves, so anything able to write them can forge them. It guards against the
  agent committing a message other than the one the reviewer read — drift and accident —
  not against someone working to defeat it.
- Whether a commit is an amend is not checked by anything.

### Layer 3: Behavioral (AI Instructions)

**Location:** `CLAUDE.md` and `AGENTS.md`

**What it does:**
- Instructs main agent to always spawn reviewer before committing
- Instructs **reviewer agent** to write `reviewer-approved` on APPROVE (using Write tool)
- Explicitly prohibits main agent from writing `reviewer-approved`
- Requires both agents to surface all actions to the user in chat

**Why still needed:**
- Hooks only validate; they don't trigger the reviewer or write the flag
- AI needs to know WHEN to spawn reviewer and WHAT to do with the result
- Transparency requirement ensures the user can audit the review in real time

**Token ownership:**
The `reviewer-approved` flag is written by the reviewer agent, not the main agent.
This is the integrity separation: the entity that evaluated the code is the same
entity that creates the approval token. The main agent's job is to spawn the
reviewer, wait for it to write the flag, then commit. Before that it writes the proposed commit
message to `reviewer-commit-message` and stages the files, because the flag names both. It commits
with `git commit -F reviewer-commit-message`.

---

## Pre-Commit Requirements (Enforced by Hooks)

Before ANY commit is allowed, all of these checks must pass — **except that the test suite
(unit, lint, build, E2E) is skipped entirely when every staged file is `.md` or `.txt`**
(`REVIEWER_TEXT_ONLY_PATTERN` in `.reviewer-config.sh`, with `package-lock.json` and the other
`REVIEWER_EXCLUDED_FILES` removed from the count first). The hook skips it and so should you;
see "Text-only commits" in `@docs/configuration/build-and-test.md` for the check to run first.
Commit size, secret scanning and reviewer approval apply to every commit regardless. The
commit-msg hook then checks the message (item 6).

### 0. Commit Size (AI commits only — hard block)

The pre-commit hook enforces atomic commit size for AI-generated commits. The limits
live in `.reviewer-config.sh` — read them there rather than from this page:

- `REVIEWER_MAX_FILES` — files staged per commit
- `REVIEWER_MAX_RENAMES` — renames, budgeted separately because they are lower-risk
  than edits
- `REVIEWER_MAX_INSERTIONS` — lines inserted

Files matching `REVIEWER_EXCLUDED_FILES` are left out of every one of those counts —
lock files are always large on dependency changes and carry no reviewable intent.

If exceeded, the commit is blocked. Split into smaller atomic commits.

**Merge commits are exempt.** A merge stages every file the incoming branch touched, so
any non-trivial merge would exceed the caps — and there is no correct move available:
the work cannot be split, and agents must not use `USER_COMMIT=1`. The caps exist to
keep *authored* commits atomic; a merge is integration, and its content was reviewed on
the branch it came from. The exemption is keyed on `.git/MERGE_HEAD`, so it applies only
while a merge is in progress.

The tradeoff is that a merge commit is the one place authored work could hide from the
caps. Audit with `git diff --cached $(cat .git/MERGE_HEAD)`, which shows only what the
merge genuinely adds.

The reviewer agent also checks this and will **REJECT** any staged set exceeding these limits.

`USER_COMMIT=1` is available for the **human's own commits** only — AI agents must never use it.

### 1. Unit Tests
```bash
npm test -- --run
```
**Why:** Validates individual components and functions work correctly in isolation.

### 2. Linter
```bash
npm run lint
```
**Why:** Enforces code style, catches potential bugs, ensures TypeScript types are correct.

### 3. Build Validation
```bash
npm run build
```
**Why:** Ensures production build succeeds, catches build-time errors.

### 4. **E2E Tests (CRITICAL)**
```bash
npm run test:e2e
```
**Why:** Catches runtime errors that unit tests miss:
- Next.js routing conflicts (different dynamic segment names)
- Server startup failures
- Integration issues between components
- Cache invalidation bugs
- Production-mode behavior

**Real example:** The routing conflict bug passed:
- ✅ Unit tests passing (`npm test -- --run`)
- ✅ Linter (0 errors)
- ✅ Build (successful)
- ❌ **E2E tests would have caught:** Server crashed on startup with "different slug names" error

### 5. Reviewer Agent Approval
Spawn reviewer agent to validate changes comply with behavioral requirements. Stage the files and
write the proposed message to `reviewer-commit-message` first: the approval names both.

### 6. Commit Message (commit-msg hook)
Rejects any message other than the one the reviewer approved, and one that breaks the format
rules. See "Commit-message hook" above.

---

## Complete Flow Diagram

```mermaid
graph TD
    A[AI makes code changes] --> B[AI reads CLAUDE.md]
    B --> C[AI writes the proposed message to reviewer-commit-message<br/>and stages the files]
    C --> D[AI spawns reviewer agent<br/>reads the message, may correct it]
    D --> E{Reviewer Decision}
    E -->|REJECT| F[AI fixes issues, restages,<br/>updates the message]
    F --> D
    E -->|APPROVE| G[Reviewer writes approval flag<br/>staged content + message hash]
    G --> H[Main agent calls Bash: git commit -F reviewer-commit-message]
    H --> I{PreToolUse Hook}
    I -->|No approval| J[BLOCKED - Exit 1]
    I -->|Expired| J
    I -->|USER_COMMIT=1| K[Bypass to git]
    I -->|Valid| K
    K --> L{Git Pre-commit Hook}
    L -->|No approval| M[BLOCKED - Exit 1]
    L -->|Expired / wrong tree| M
    L -->|USER_COMMIT=1| N[Skip approval + size checks<br/>E2E too if REVIEWER_E2E_ON_USER_COMMIT=0]
    L -->|Valid| O[Consume approval flag]
    N --> Q[Tests, lint, build, secrets<br/>E2E per config]
    O --> Q
    Q -->|Any fail| M
    Q -->|All pass| R[Record the approved message hash<br/>not under USER_COMMIT=1]
    R --> S{commit-msg hook}
    S -->|Not the approved message,<br/>expired, or bad format| M
    S -->|Approved message| P[Commit succeeds]
    S -->|USER_COMMIT=1 or merge| P

    style I fill:#fff3cd
    style L fill:#d1ecf1
    style S fill:#d1ecf1
    style J fill:#f8d7da
    style M fill:#f8d7da
    style P fill:#d4edda
```

---

## Testing the Enforcement

### Test 1: No Approval (Should Block)

```bash
# Make a change
echo "test" >> README.md
git add README.md

# Try to commit without reviewer approval
git commit -m "test"

# Expected output:
# [BLOCKED] No reviewer approval found
#
# Required before git commit:
#   1. Spawn reviewer agent with Agent tool
#   2. Get APPROVE decision from agent
#   3. Reviewer agent writes the approval flag
#   4. Then commit within REVIEWER_APPROVAL_TIMEOUT, without restaging
#
# For manual commits: USER_COMMIT=1 git commit -m "message"
```

### Test 2: USER_COMMIT Bypass (Should Allow)

```bash
# Same setup
echo "test" >> README.md
git add README.md

# Commit with bypass
USER_COMMIT=1 git commit -m "test"

# Expected output:
# [OK] User commit (bypassing reviewer)
# [OK] Command validated
# (commit succeeds)
```

### Test 3: Fresh Approval (Should Allow)

```bash
# Write the message, then a flag for it (simulating reviewer). The flag is
# "<timestamp> <index-fingerprint> <message-hash>" — a flag without the message hash is
# rejected as the pre-message-binding v2 format, a bare timestamp as v1.
printf '%s\n' "feat: test" "" "Co-Authored-By: Claude <noreply@anthropic.com>" > reviewer-commit-message
printf '%s %s %s' "$(date +%s)" "$(bash .githooks/lib/approval.sh fingerprint)" "$(bash .githooks/lib/approval.sh message-hash)" > reviewer-approved

# Try commit
git commit -F reviewer-commit-message

# Expected output (the hashes will differ):
# ✅ Reviewer agent approved (2s ago, tree 6ba6a7851ce9, message 3f1c0d2a9b7e)
# [OK] Command validated
# (pre-commit hook also validates, then deletes flag)
```

### Test 4: Expired Approval (Should Block)

```bash
# Create old approval (6 minutes ago)
FP=$(bash .githooks/lib/approval.sh fingerprint)
MH=$(bash .githooks/lib/approval.sh message-hash)
printf '%s %s %s' "$(($(date +%s) - 360))" "$FP" "$MH" > reviewer-approved
# Note: the hook deletes the flag when it rejects, so re-create it for each attempt.
# Also worth trying:
#   printf '%s %s %s' "$(($(date +%s) + 9999))" "$FP" "$MH"   # future date — rejected; used
#                                                     # to be accepted indefinitely
#   printf '%s' "$(date +%s)"                        # v1 bare timestamp — rejected
#   printf '%s %s' "$(date +%s)" "$FP"               # v2, no message hash — rejected
#   printf '%s %s %s' "$(date +%s)" "$FP" "$MH"; git add <any file>   # restaged after
#                                                     # approval, so the fingerprint no
#                                                     # longer matches — rejected
#   edit reviewer-commit-message after hashing it    # message changed after approval —
#                                                     # accepted by pre-commit, rejected
#                                                     # by commit-msg

# Try commit
git commit -F reviewer-commit-message

# Expected output:
# ❌ BLOCKED: Reviewer approval expired (360s old)
#    Spawn the reviewer agent again and get fresh approval
```

---

## Configuration Files

### `.claude/settings.json`

```json
{
  "permissions": {
    "allow": [
      "Bash(git commit*)",
      "Bash(git add*)",
      "Write(*)",
      "Agent(subagent_type=reviewer)"
    ]
  },
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "Bash",
        "hooks": [
          {
            "type": "command",
            "command": "node .claude/helpers/hook-handler.cjs pre-bash",
            "timeout": 5000
          }
        ]
      }
    ]
  }
}
```

**Critical permissions:**
- `"Write(*)"` - Allows reviewer agent to write approval flag without user prompt. The main agent shares this permission but MUST NOT use it to write `reviewer-approved` directly.
- Must be exactly `"Write(*)"`, not `"Write(.git/**/*)"` (glob matching issue)

### `.claude/helpers/hook-handler.cjs`

See Layer 1 implementation above.

**Key logic points:**
- Checks `cmd.includes('git commit')` to detect commit commands
- Reads `process.env.USER_COMMIT` for bypass
- Uses `fs.existsSync()` to check that `.githooks/lib/approval.sh` is present
- Delegates all flag validation to that script via `spawnSync(... 'peek')`, and blocks
  if it cannot be run at all
- Exits with **`process.exit(2)`** to block. Only exit 2 blocks a `PreToolUse` tool
  call; every other non-zero code is a non-blocking error and the call proceeds. The
  handler previously used `exit(1)`, so it printed `[BLOCKED]` and allowed the commit.
  There is no `exit(1)` left in it; unrecognised commands exit 0.

---

## Comparison: Before vs After

### Before (Behavioral Only)

| Check | Enforcement | Timing | Can Bypass |
|-------|-------------|--------|------------|
| Reviewer spawning | AI follows CLAUDE.md | Before committing | Forgetfulness |
| Approval validation | Git pre-commit hook | At commit time | `--no-verify` |
| Expiration check | Git pre-commit hook | At commit time | `--no-verify` |

**Problem:** If AI forgot to spawn reviewer, nothing stopped it until pre-commit hook ran.

### After (Programmatic + Behavioral)

| Check | Enforcement | Timing | Can bypass? |
|-------|-------------|--------|-------------|
| Reviewer spawning | AI follows CLAUDE.md | Before committing | Yes — behavioural only |
| Approval validation | PreToolUse hook | Before git commit starts | Yes — layer may not be installed or live |
| Expiration check | PreToolUse hook | Before git commit starts | Yes — same |
| **Approval re-validation** | **Git pre-commit hook** | **At commit time** | **`--no-verify`** |
| **Full test suite** | **Git pre-commit hook** | **At commit time** | **`--no-verify`** |
| **Commit size cap** | **Git pre-commit hook** | **At commit time** | **`--no-verify`** |
| **Secrets check** | **Git pre-commit hook** | **At commit time** | **`--no-verify`** |
| **Approved message** | **Git commit-msg hook** | **At commit time** | **`--no-verify`** |
| **Message format** | **Git commit-msg hook** | **At commit time** | **`--no-verify`** |

**Nothing here is unbypassable.** `--no-verify` skips every git hook and is already
auto-approved by `Bash(git commit*)` / `Bash(git commit:*)`, so there is no permission
barrier. The improvement over the "before" state is real but narrower than it looks: a
commit missing approval now fails fast with actionable instructions, provided Layer 1 is
installed and exiting 2.

---

## Edge Cases

### What if `.claude/helpers/hook-handler.cjs` is deleted?

- PreToolUse hook won't run (hook file missing)
- Git pre-commit hook still validates — and it is the layer that was doing the real work anyway
- AI will fail to commit and see pre-commit hook error

### What if both hooks are bypassed?

- PreToolUse hook: runs before tool execution, and blocks only when it exits 2 *and* its
  registered command does not swallow the code. A wrapper ending in `|| true` disables it
  entirely — check `.claude/settings.json` before assuming this layer is live.
- Git hooks (pre-commit and commit-msg): bypassable with `git commit --no-verify`
- **`--no-verify` is already auto-approved.** `.claude/settings.json` allows
  `Bash(git commit*)` and `.claude/settings.local.json` allows `Bash(git commit:*)` —
  both are prefix wildcards that match it. There is no permission barrier here.

So the honest description is a single enforced layer: the git hooks. pre-commit requires a
fresh reviewer-written flag, caps commit size, and fails on the test suite. commit-msg requires
the message to be the one the reviewer approved, and well formed. All of it is bypassable with
`--no-verify`.

### What if approval file is corrupted?

**Fixed in the JS handler 2026-09-02.** `parseInt()` returned `NaN`, `NaN >= 300` is
`false`, so the staleness check passed and any garbage in the file authorised a commit.
The handler now rejects with `exit(2)` when the timestamp is `NaN` or `<= 0`.

**Superseded.** Both layers now run the *same code* — `.githooks/lib/approval.sh` —
so there is no longer a parity property to maintain or verify. The history is worth
keeping only as the reason the shared file exists: while the checks were implemented
twice, once in bash and once in JavaScript, they drifted on leading whitespace, on
interior whitespace, on `parseInt` leniency, and on UTF-8 BOM handling. Each drift was
found by testing the two against each other across 21 inputs, and each fix had to be
applied twice. Parity is now structural rather than tested.

The `^[0-9]{1,11}$` guard survives the consolidation and now lives once, in
`.githooks/lib/approval.sh`. It earns its place twice over, because the same value is
consumed by two different paths: bash arithmetic, where `$((...))` on garbage yields
`0` and so reads as a *brand-new* approval rather than an invalid one; and the JS
caller, where `parseInt` is lenient enough that `parseInt('1756800000junk')` returns a
valid-looking timestamp. One regex, two consumption paths.

---

## Troubleshooting

### "Command validated" but commit still blocked

- PreToolUse hook passed (approval valid)
- A git hook failed on a different check: pre-commit (size, suite, secrets) or commit-msg (not
  the message the reviewer approved, or a format problem)
- Check the git hook output for details. A commit-msg rejection costs a fresh review, because
  pre-commit has already spent the flag

### "Reviewer agent approved (Xs ago, tree ...)" but commit blocked later

- Approval was valid when PreToolUse ran
- By the time the pre-commit hook ran, the approval had passed `REVIEWER_APPROVAL_TIMEOUT`
- Solution: Commit faster after approval, or get new approval

### USER_COMMIT=1 doesn't work

- Check: `echo $USER_COMMIT` (must be "1")
- PreToolUse checks `process.env.USER_COMMIT`
- Git hook checks `$USER_COMMIT` shell variable
- Must set for both: `USER_COMMIT=1 git commit -m "msg"`

---

## Security Considerations

### Is USER_COMMIT=1 a security risk?

**No**, because:
- Only bypasses reviewer requirement
- **Does NOT** bypass secrets check
- **Does NOT** bypass dangerous command check
- User still responsible for their own commits

### Can approval file be forged?

**Yes**, but:
- File is at project root (`reviewer-approved`) and gitignored — never committed
- Only affects local commits
- The timestamp is validated **two-sided**, so neither a stale nor a future-dated
  forgery is accepted.
- A value that is not a plain integer is rejected before any arithmetic.
- **A forged flag must also carry the current index fingerprint.** Guessing is not the
  obstacle — the fingerprint is computable by anyone who can read the repo — but it does
  mean a flag is only ever valid for one exact staged state. A captured or reused flag
  stops working the moment anything is staged or unstaged, which is the realistic
  failure mode this defends against: an approval issued for one diff authorising another.
- **A forged flag must also carry the hash of the message it covers**, and commit-msg refuses
  any other message. Like the fingerprint this is computable by anyone who can read the
  repo, so it defends against drift — an approval for one message authorising another —
  not against a determined forger. The same holds for the one-shot file pre-commit leaves
  for commit-msg, and for `MERGE_HEAD`, which exempts a merge from the message check.
- A rejected flag is deleted, so it cannot be silently retried. That is all deletion
  buys; anything able to write a forged flag can write another.
- Both layers run the same validation, so a forgery cannot pass one and fail the other.
  Only the pre-commit hook, the commit-msg hook and the shared script are tracked in git.

### What if malicious code modifies hook-handler.cjs?

- The handler is gitignored (`.gitignore:45` ignores all of `.claude/`), so changes affect
  only the local environment
- **Code review would NOT catch an edit to it** — the file is untracked, so it never
  appears in a diff.
- The pre-commit hook is the tracked, reviewable layer, and is the actual defense

---

## Future Improvements

> The corruption check, the two-sided timestamp bound and the configurable timeout that
> used to head this list are all **implemented**, in `.githooks/lib/approval.sh`, which
> both layers run. See `reviewer_validate_approval` there for the `^[0-9]{1,11}$` guard,
> the two-sided bound and the trim semantics. The timeout comes from
> `REVIEWER_APPROVAL_TIMEOUT`: the hook passes it into the validator, and the PreToolUse
> handler parses the same value out of `.reviewer-config.sh`, so both layers honour it.

### 1. Automatic Reviewer Spawning

```javascript
// When git commit detected without approval, auto-spawn reviewer
if (!fs.existsSync(approvalFile)) {
  console.log('[AUTO] Spawning reviewer agent...');
  // Trigger Agent tool with reviewer prompt
  // Wait for approval
  // Then proceed with commit
}
```

This would make the workflow fully automatic, but requires IPC between hook and Claude Code.

---

## Summary

**Before every commit that changes source:**
1. ✅ Unit tests must pass
2. ✅ Linter must pass
3. ✅ Build must succeed
4. ✅ **E2E tests must pass** ← Critical for catching runtime errors. The pre-commit hook runs
   them and gates on them; the reviewer agent deliberately does not (items 1–3 are the
   reviewer's cheap checks), so the suite is not run twice per commit
5. ✅ Reviewer agent approves AND writes the `reviewer-approved` flag

**Text-only commits run none of 1–4** — neither the hook nor you. Item 5 still applies.

**Token ownership — the integrity guarantee:**
- The **reviewer agent** writes `reviewer-approved` on APPROVE (not the main agent)
- The main agent MUST NOT write this file
- The separation ensures the entity that evaluated the code creates the approval token
- Both agents surface all actions to the user in chat for real-time auditing

**What this system actually ensures — one enforced layer:**
- ✅ A commit without a fresh reviewer-written approval flag fails at the pre-commit hook
- ✅ A commit whose message is not the one the reviewer approved fails at the commit-msg hook
- ✅ The approval token is written by the reviewer, never self-approved by the main agent
- ✅ The full suite runs at commit time (except on a text-only staged set, where neither the hook nor the reviewer runs it); the reviewer's own run is not trusted
- ✅ Clear, actionable error messages guide the user
- ✅ `USER_COMMIT=1` is respected for human commits
- ⚠️ Layer 1 fails *earlier* than the hook when installed and exiting 2 — but it is
  untracked, so never assume it is present
- ⚠️ `--no-verify` bypasses all of it

See @docs/REVIEWER_SETUP.md for installation instructions.
