#!/usr/bin/env bash
# install.sh — install the enforcement git hooks.
# Source: https://github.com/jazzsequence/claude-code-reviewer
#
# Safe to re-run, and you SHOULD re-run it after pulling changes that touch
# .githooks/. The installed hooks are copies in .git/hooks/, so edits to the tracked
# sources have no effect until this runs. A silently stale installed hook is the
# failure mode this exists to prevent.
#
# Every hook in HOOKS goes through the same path. Managed files are tracked in
# .reviewer-manifest with the hash they had at install time:
#   - installed copy unchanged since install  → updated in place
#   - installed copy edited by hand           → preserved, with a diff, and a warning
# So local customisation is never silently clobbered by an upstream change.
#
#   ./.githooks/install.sh            # install or update
#   ./.githooks/install.sh --check    # report status, change nothing
#   ./.githooks/install.sh --force    # overwrite even a customised hook

set -e

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BOLD='\033[1m'
NC='\033[0m'

REPO_ROOT=$(git rev-parse --show-toplevel 2>/dev/null || pwd)
cd "$REPO_ROOT"

# pre-commit gates what is staged; commit-msg checks the message that will be committed.
HOOKS="pre-commit commit-msg"
# Sourced by pre-commit at runtime rather than inlined, so it is tracked like a hook.
LIB_FILES=".githooks/lib/approval.sh"

MANIFEST="$REPO_ROOT/.reviewer-manifest"
MODE="install"
case "${1:-}" in
    --check) MODE="check" ;;
    --force) MODE="force" ;;
    "")      ;;
    *) echo "usage: install.sh [--check|--force]" >&2; exit 64 ;;
esac

hash_of() { shasum -a 256 "$1" 2>/dev/null | cut -d' ' -f1; }

manifest_hash() {
    [ -f "$MANIFEST" ] || return 0
    grep -F "	$1" "$MANIFEST" 2>/dev/null | tail -1 | cut -f1
}

echo -e "${BOLD}claude-code-reviewer — hook installation${NC}"
echo ""

# ── Preflight ────────────────────────────────────────────────────────────────
# The pre-commit hook sources the lib at runtime rather than inlining it, so a missing lib
# means every commit is blocked. Fail here, loudly, rather than there. Every source is
# checked before anything is installed, so a broken one never leaves a half-installed set.
for REQUIRED in $(for HOOK in $HOOKS; do echo ".githooks/$HOOK"; done) $LIB_FILES; do
    if [ ! -f "$REQUIRED" ]; then
        echo -e "${RED}❌ $REQUIRED is missing${NC}"
        echo "   The hooks cannot run without it."
        exit 1
    fi
    if ! bash -n "$REQUIRED"; then
        echo -e "${RED}❌ Syntax error in $REQUIRED — not installing${NC}"
        exit 1
    fi
done

if [ -f .reviewer-config.sh ] && ! bash -n .reviewer-config.sh; then
    echo -e "${RED}❌ Syntax error in .reviewer-config.sh — not installing${NC}"
    exit 1
fi

if [ ! -f .reviewer-config.sh ]; then
    echo -e "${YELLOW}⚠️  No .reviewer-config.sh — the hook will use its built-in defaults${NC}"
    echo "   Those skip E2E entirely. Create one to enable it."
    echo ""
fi

# ── Install the hooks ────────────────────────────────────────────────────────
# Lines for the manifest, accumulated as each hook is handled. A hook that was preserved keeps
# the hash it was recorded with, NOT the hash of the customised copy: recording that would make
# the next run read the edited copy as "unchanged since install" and overwrite it.
MANIFEST_LINES=()
BLOCKED=0

install_hook() {
    local NAME="$1"
    local SRC=".githooks/$NAME"
    local DEST=".git/hooks/$NAME"
    local SRC_HASH DEST_HASH RECORDED STATUS

    SRC_HASH=$(hash_of "$SRC")
    RECORDED=$(manifest_hash "$DEST")

    STATUS="new"
    if [ -f "$DEST" ]; then
        DEST_HASH=$(hash_of "$DEST")
        if [ "$DEST_HASH" = "$SRC_HASH" ]; then
            STATUS="current"
        elif [ -n "$RECORDED" ] && [ "$DEST_HASH" = "$RECORDED" ]; then
            STATUS="stale"        # unchanged since we installed it — safe to update
        elif [ -z "$RECORDED" ]; then
            # No manifest entry at all: this hook predates manifest tracking, so we
            # cannot tell "old version of ours" from "hand-written by the user".
            # Running install.sh is an explicit instruction to install, so proceed —
            # but back the existing one up first rather than destroying evidence.
            STATUS="unmanaged"
        else
            STATUS="customised"   # edited since we installed it
        fi
    fi

    case "$STATUS" in
        current) echo -e "${GREEN}✅ $NAME: installed hook is already current${NC}" ;;
        new)     echo "   Installing $DEST" ;;
        stale)   echo "   Updating $DEST (unchanged since last install)" ;;
        unmanaged)
            echo -e "${YELLOW}⚠️  $DEST exists but predates manifest tracking${NC}"
            echo "   Backing it up to ${DEST}.bak before installing."
            ;;
        customised)
            echo -e "${YELLOW}⚠️  $DEST differs from $SRC and was not installed by this script${NC}"
            echo "   Differences:"
            diff "$DEST" "$SRC" | sed 's/^/     /' | head -20 || true
            if [ "$MODE" != "force" ]; then
                echo ""
                echo -e "${YELLOW}   Preserved. Re-run with --force to overwrite.${NC}"
            fi
            ;;
    esac

    if [ "$MODE" = "check" ]; then
        echo "   $NAME status: $STATUS (no changes made)"
        return 0
    fi

    if [ "$STATUS" = "customised" ] && [ "$MODE" != "force" ]; then
        BLOCKED=1
        MANIFEST_LINES+=("$(printf '%s\t%s' "$RECORDED" "$DEST")")
        return 0
    fi

    # Back up whenever the destination is not something we installed. `customised` only
    # reaches here under --force (the non-force path returns above), and it is the case where
    # the file is *certainly* the user's work — the manifest establishes it was edited after
    # we installed it. `unmanaged` is merely uncertain. Backing up the uncertain case but
    # not the certain one inverts the safety. --force makes the overwrite intentional; it
    # does not make the loss recoverable.
    if [ "$STATUS" = "unmanaged" ] || [ "$STATUS" = "customised" ]; then
        cp "$DEST" "${DEST}.bak"
    fi

    if [ "$STATUS" != "current" ]; then
        cp "$SRC" "$DEST"
        chmod +x "$DEST"
    fi

    # Verify the copy rather than trusting cp. An installed hook that has drifted from
    # its source is invisible until it misbehaves.
    if ! diff -q "$SRC" "$DEST" > /dev/null; then
        echo -e "${RED}❌ Installed hook differs from $SRC after copying${NC}"
        exit 1
    fi

    MANIFEST_LINES+=("$(printf '%s\t%s' "$(hash_of "$DEST")" "$DEST")")
}

for HOOK in $HOOKS; do
    install_hook "$HOOK"
done

for LIB in $LIB_FILES; do
    chmod +x "$LIB"
done

if [ "$MODE" = "check" ]; then
    echo ""
    echo "   (no changes made)"
    exit 0
fi

# ── Record what we installed ─────────────────────────────────────────────────
{
    echo "# claude-code-reviewer managed files — hash recorded at install time."
    echo "# Used to tell 'unchanged since install' from 'edited by hand'."
    for LINE in "${MANIFEST_LINES[@]}"; do
        echo "$LINE"
    done
    for LIB in $LIB_FILES; do
        printf '%s\t%s\n' "$(hash_of "$LIB")" "$LIB"
    done
} > "$MANIFEST"

if [ "$BLOCKED" = "1" ]; then
    echo ""
    echo -e "${YELLOW}⚠️  A customised hook was preserved; the rest were installed.${NC}"
    exit 1
fi

APPROVAL_VERSION=$(bash .githooks/lib/approval.sh version 2>/dev/null || echo "unknown")

echo ""
echo -e "${GREEN}✅ Hooks installed${NC} (${HOOKS// /, }; approval format v${APPROVAL_VERSION})"
echo ""
echo "pre-commit will now:"
echo "  1. Require reviewer agent approval for AI-generated changes"
echo "  2. Verify the approval was issued for the exact staged content"
echo "  3. Enforce commit size limits from .reviewer-config.sh"
echo "  4. Run the configured test, lint, build and E2E commands"
echo "  5. Block commits containing secrets or credentials"
echo ""
echo "commit-msg will now reject a message whose subject is over 72 characters, is not a"
echo "Conventional Commits subject, or lacks the Co-Authored-By: Claude trailer."
echo ""
echo -e "${YELLOW}Approval flags are bound to a fingerprint of the git index.${NC}"
echo "Restaging after a review invalidates the approval, because the reviewer"
echo "approved content that is no longer what you are committing. Re-run the"
echo "reviewer rather than looking for a way around it."
echo ""
echo "For your own manual changes:"
echo "  USER_COMMIT=1 git commit -m \"message\""
