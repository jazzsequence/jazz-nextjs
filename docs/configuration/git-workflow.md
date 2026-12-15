# Git Workflow & Commit Practices

## Pre-Commit Validation

**MANDATORY**: All commits require reviewer agent approval. See `@docs/REVIEWER_WORKFLOW.md` for full details.

**Three layers, one of them reliably enforced** (see `@docs/REVIEWER_WORKFLOW.md`):
1. **PreToolUse Hook** - Blocks git commit before it executes
2. **Pre-commit Hook** - **the layer that actually gates**; runs the full suite
3. **Behavioral** - AI spawns reviewer proactively

## Git Command Workflow

**IMPORTANT**: NEVER chain git commands with `&&` or `;`

**Correct workflow**:
```bash
npm test -- --run  # Separate command
npm run lint       # Separate command
git add src/file.ts
# write the proposed message to reviewer-commit-message, then spawn the reviewer
git commit -F reviewer-commit-message
```

**WRONG** (do not do this):
```bash
npm test -- --run && git add . && git commit -m "message"  # ❌ Don't chain
```

## Commit Standards

### Conventional Commits

Follow [Conventional Commits](https://www.conventionalcommits.org/) format:

```
<type>(<scope>): <description>

[optional body]

[optional footer]
```

**Types**:
- `feat`: New feature
- `fix`: Bug fix
- `docs`: Documentation only
- `style`: Formatting, missing semi colons, etc.
- `refactor`: Code change that neither fixes a bug nor adds a feature
- `perf`: Performance improvement
- `test`: Adding missing tests
- `build`: Build system or dependency changes
- `ci`: CI configuration
- `revert`: Reverting an earlier commit
- `chore`: Updating build tasks, package manager configs, etc.

### Co-Authoring

**All commits must include co-author attribution**. The trailer is the last paragraph of the message in `reviewer-commit-message`:

```
feat: add new feature

Co-Authored-By: Claude <noreply@anthropic.com>
```

**Note**: Use `noreply@anthropic.com` — not `claude@anthropic.com` or `claude-flow@anthropic.com`. The `commit-msg` hook rejects the others. A model name after `Claude` is accepted (`Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`), so use whatever attribution line the session gives you.

The `commit-msg` hook (`.githooks/commit-msg`, installed by `./.githooks/install.sh`) also rejects a subject over 72 characters and one that is not a Conventional Commits subject. Merge commits are exempt, and `USER_COMMIT=1` skips it, as it does `pre-commit`. `git revert` never runs `commit-msg`, so a revert is not checked.

### Commit Message Format

An AI commit is made with `git commit -F reviewer-commit-message`, so the message committed is
the one the reviewer approved. The guidance below is for the human's own commits and for any
`-m` use. Use multiple `-m` flags for multi-line commits. **Do NOT use HEREDOC syntax** — heredoc spans multiple lines and breaks the `Bash(git commit*)` auto-approval pattern:

```bash
git commit -m "feat(api): add WordPress MCP integration" \
  -m "- Add stdio-to-HTTP proxy for MCP server
- Configure Claude Code MCP client
- Document MCP workflow in CLAUDE.md" \
  -m "Co-Authored-By: Claude <noreply@anthropic.com>"
```

## Incremental Commits

- Make **small, focused commits** as work progresses
- Each logical unit of work should be committed separately
- **NEVER amend commits** - always create new commits instead
- First commit may be larger, subsequent commits should be atomic

**Why no amending?**
- Amended commits require force push (forbidden)
- Preserves complete history
- Easier to revert specific changes

## Commit Safety

### NEVER

- ❌ Commit secrets, `.env` files, or credentials
- ❌ Use `git commit --no-verify` (bypasses hooks)
- ❌ Use `git commit --amend` (requires force push)
- ❌ Force push to `main`/`master`
- ❌ Chain git commands with `&&`
- ❌ Stage all files with `git add .` (use specific files)

### ALWAYS

- ✅ Get reviewer agent approval before committing
- ✅ Run all tests before staging files — unless the staged set is text-only (see "Pre-Commit Hook Notes" below)
- ✅ Stage specific files by name
- ✅ Create new commits (not amend)
- ✅ Include co-author attribution
- ✅ Write clear, descriptive commit messages

## Allowed Prompts

**Project-specific auto-approved commands** (`.claude/settings.json`). The allow list is longer
than this; these are the entries the commit and review flow depends on:

```json
{
  "permissions": {
    "allow": [
      "Bash(git commit*)",
      "Bash(git add*)",
      "Write(*)",
      "Agent(subagent_type=reviewer)"
    ]
  }
}
```

`git add` and `git commit` are auto-approved for a smooth TDD workflow in this project only.
`Write(*)` is what lets the reviewer agent write the approval flag without a prompt — see the
note below on why that is a discipline boundary rather than a technical one. Read the real
file rather than this excerpt: it is gitignored and machine-local, so any list here goes stale.

## Reviewer Workflow Integration

### Complete Flow

1. **Make changes** - Edit files, write code
2. **Run tests locally** - Verify all pass; skip them entirely for a text-only staged set (see "Pre-Commit Hook Notes" below)
3. **Write the proposed commit message** - to `reviewer-commit-message` (gitignored)
4. **Stage files** - `git add specific-file.ts`; the approval is for exactly what is staged
5. **Spawn reviewer agent** - it reads and may correct the message, and writes the approval flag - never the main agent
6. **Restage nothing** - staging or unstaging after the approval invalidates it
7. **Commit** - `git commit -F reviewer-commit-message`; pre-commit validates approval and commit-msg checks the message is the one the reviewer approved

### Approval Flag

**Location**: `<project-root>/reviewer-approved` (repo root, not `.git/hooks/`)
**Content**: `<unix-timestamp> <index-fingerprint> <message-hash>` — a flag without a message hash, or a bare timestamp, is rejected
**Lifetime**: `REVIEWER_APPROVAL_TIMEOUT` in `.reviewer-config.sh`, and only for the staged content it was written against

**Written by the reviewer agent on APPROVE — never by the main agent.** The main agent
holds the same `Write(*)` permission, so this is a discipline boundary rather than a
technical one: if the agent under review can approve itself, the review means nothing.

```typescript
// Inside the reviewer agent, on APPROVE — as its LAST action:
const flag = await Bash({
  command: 'printf "%s %s %s" "$(date +%s)" "$(bash .githooks/lib/approval.sh fingerprint)" "$(bash .githooks/lib/approval.sh message-hash)"'
});
await Write({
  file_path: "/Users/chris.reynolds/git/jazz-nextjs/reviewer-approved",
  content: flag.trim()
});
```

The flag is `<unix-timestamp> <index-fingerprint> <message-hash>`. The fingerprint binds the
approval to the exact staged content and the hash to the exact message in
`reviewer-commit-message`, so it must be written **last** — staging or unstaging anything, or
editing the message, afterwards invalidates it. That is the point: it stops an approval issued for
one diff from authorising a different one.

## Pre-Commit Hook Notes

- Lock files (`REVIEWER_EXCLUDED_FILES` in `.reviewer-config.sh` — `package-lock.json`, `yarn.lock`, `pnpm-lock.yaml`) are left out of every size count: files, renames and insertions. Lockfile changes are always large on dependency installs and are not meaningful to review for size.
- Commits with a **text-only** staged set skip the test suite entirely — every file left is `.md` or `.txt` after those lock files are removed from the count, so a lock-file-only stage qualifies too. Blocklist by extension, so new or unknown file types run the full suite by default.

## User Bypass

For the **human's** own manual commits (not AI-generated):

```bash
USER_COMMIT=1 git commit -m "Your commit message"
```

This bypasses the reviewer approval requirement. **AI agents must never use this bypass.**

## Branch Strategy

**Main branch**: `main`
- Production-ready code only
- All changes via reviewer-approved commits
- Never force push

**Feature branches**: Optional
- For experimental work
- Merge to main via reviewed commits
- Delete after merge

## Pull Requests

When creating PRs:

1. **Title**: Short (under 70 characters)
2. **Description**: Detailed summary, test plan
3. **Link issues**: Reference relevant issues/tickets
4. **All checks passing**: Tests, lint, build before creating PR

**Example PR description**:
```markdown
## Summary
- Add WordPress MCP integration
- Configure stdio-to-HTTP proxy
- Document workflow

## Test Plan
- [ ] Unit tests pass
- [ ] E2E tests pass
- [ ] MCP server connects successfully
- [ ] Documentation updated

🤖 Generated with [Claude Code](https://claude.com/claude-code)
```

## Resources

- Reviewer Workflow: `@docs/REVIEWER_WORKFLOW.md`
- Reviewer Setup: `@docs/REVIEWER_SETUP.md`
- Conventional Commits: https://www.conventionalcommits.org/
- Pantheon Skills (commit conventions): `pantheon-skills:commit-conventions`
