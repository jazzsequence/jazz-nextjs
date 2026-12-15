#!/usr/bin/env bash
# approval.sh — reviewer approval flag validation.
#
# ONE implementation, used by both enforcement layers:
#   Layer 1  .claude/helpers/hook-handler.cjs  (PreToolUse, advisory, gitignored)
#   Layer 2  .githooks/pre-commit              (git hook, gates the commit)
#
# Layer 1 is gitignored, so it can never be shipped or reviewed. Previously each
# layer reimplemented these checks, and keeping them in agreement was manual: the
# two drifted on leading whitespace, on interior whitespace, on parseInt leniency,
# and on whether a UTF-8 BOM counts as whitespace. Every one of those was a case
# where the advisory layer accepted a flag the gate rejected, or vice versa. Sourcing
# this file from both makes parity structural instead of maintained.
#
# Usage — sourced:
#     source "$(git rev-parse --show-toplevel)/.githooks/lib/approval.sh"
#     reviewer_validate_approval "$APPROVAL_FILE" "$TIMEOUT" || exit 1
#
# Usage — executed (how Layer 1 calls it):
#     bash .githooks/lib/approval.sh check [approval_file] [timeout]
#     # exit 0 = valid, 1 = rejected. Messages on stdout/stderr.
#
# APPROVAL FLAG FORMAT (v3):
#
#     <unix-timestamp> <index-fingerprint> <message-hash>
#
# The fingerprint binds the approval to the exact staged content. Without it the
# gate only ever answered "did someone approve recently", never "did someone approve
# THIS" — so any unconsumed flag authorised whatever happened to be staged next.
# That is not hypothetical: a reviewer issuing a flag and the agent then restaging
# produces a commit that looks approved and was not.
#
# The message hash binds the approval to the commit MESSAGE the reviewer read, for the same
# reason. A reviewer that only ever sees the diff cannot judge or correct the message, and an
# agent that writes whatever message it likes after the review makes items 15, 17 and 18 of
# the checklist unreviewable. pre-commit cannot see the message (git has not written it yet),
# so it records the approved hash for commit-msg, which can. See reviewer_record_message_binding.
#
# v1 flags (bare timestamp) and v2 flags (no message hash) are REJECTED, not grandfathered. An accepted v1 flag is
# the same hole wearing a different hat, and the reviewer agent is the component that
# writes the flag — so this is a coordinated upgrade, not a third-party break. The
# remedy is one step: re-run the reviewer.

# Colours: honour the caller's if sourced, define them if executed standalone.
: "${RED:=$'\033[0;31m'}"
: "${GREEN:=$'\033[0;32m'}"
: "${YELLOW:=$'\033[1;33m'}"
: "${NC:=$'\033[0m'}"

REVIEWER_APPROVAL_FORMAT_VERSION=3

# Fingerprint the git index — i.e. exactly what a commit would record.
#
# `git ls-files -s | git hash-object --stdin` rather than `git write-tree`:
# write-tree creates tree objects in the object database as a side effect, and this
# runs on every commit attempt from a PreToolUse hook, where a read should not
# mutate anything. hash-object without -w writes nothing. Verified byte-stable
# across repeated invocations, and it changes when the staged set changes and
# returns to its prior value when a file is unstaged.
reviewer_index_fingerprint() {
    # `-C <root>`, `--full-name` and the `:/` pathspec are all load-bearing. Bare
    # `git ls-files -s` is scoped to the current directory subtree and prints paths
    # RELATIVE to cwd, so the fingerprint would depend on where it was invoked from.
    # The git hook runs at the repo root, but the PreToolUse handler uses
    # process.cwd(), which need not be. Worse than a mismatch: from a subdirectory
    # the fingerprint would cover only that subtree, so staging a file anywhere else
    # would not invalidate the approval — defeating the whole point of binding.
    local root
    root=$(git rev-parse --show-toplevel 2>/dev/null) || return 1
    git -C "$root" ls-files -s --full-name -- :/ 2>/dev/null | git hash-object --stdin 2>/dev/null
}

# Where the reviewer writes the message it reviewed (and may have corrected). The agent commits
# that file with `git commit -F`, so the bytes it commits are the bytes that were reviewed.
: "${REVIEWER_MESSAGE_FILE:=reviewer-commit-message}"

# Hash a commit message the way git will record it.
#
# `git stripspace` is git's own whitespace cleanup — trailing whitespace, runs of blank lines,
# leading and trailing blank lines, a missing final newline — so two messages that commit
# identically hash identically, and a message the reviewer wrote with the Write tool matches the
# one `git commit -F` records. It deliberately does NOT strip `#` lines: `git commit -F` keeps
# them in the commit, so they are part of what was reviewed.
reviewer_message_hash() {
    [ -f "$1" ] || return 1
    git stripspace < "$1" 2>/dev/null | git hash-object --stdin 2>/dev/null
}

# Absolute path of the one-shot file pre-commit leaves for commit-msg. Under the git dir, via
# --git-path, so it is right in a linked worktree; git prints it relative to the cwd.
reviewer_binding_path() {
    local root path
    root=$(git rev-parse --show-toplevel 2>/dev/null) || return 1
    path=$(cd "$root" && git rev-parse --git-path reviewer-approved-message 2>/dev/null) || return 1
    case "$path" in
        /*) printf '%s' "$path" ;;
        *)  printf '%s/%s' "$root" "$path" ;;
    esac
}

# Called by pre-commit as its LAST step, once the flag has been validated and consumed and every
# check has passed. Recording it any earlier would leave an unspent binding behind a commit that
# a later check went on to block. Not consuming the flag later is deliberate: pre-commit spends
# it in its first check, and a failure after that costs a fresh review, as it always has.
reviewer_record_message_binding() {
    local hash="$1" path fp
    path=$(reviewer_binding_path) || return 1
    fp=$(reviewer_index_fingerprint) || return 1
    printf '%s %s %s' "$(date +%s)" "$fp" "$hash" > "$path"
}

reviewer_discard_message_binding() {
    local path
    path=$(reviewer_binding_path) || return 0
    rm -f "$path"
}

# commit-msg's check: is THIS message the one the reviewer approved?
#   reviewer_check_message_binding <message_file> <timeout_seconds>
#   0 = yes. 1 = no, with the reason in REVIEWER_BINDING_PROBLEM.
#
# The binding is spent on first read, whatever the outcome. One approval buys one commit attempt:
# a rejected message must go back through review, not be retried against the same binding.
reviewer_check_message_binding() {
    local msg_file="$1" timeout="${2:-300}"
    local path raw time fp hash
    REVIEWER_BINDING_PROBLEM=""

    path=$(reviewer_binding_path) || { REVIEWER_BINDING_PROBLEM="Could not locate the git directory."; return 1; }

    if [ ! -f "$path" ]; then
        REVIEWER_BINDING_PROBLEM="No reviewer-approved message was recorded for this commit. pre-commit records it only after it validates the reviewer's approval, so this commit has no approval for any message. Spawn the reviewer with the proposed message in ${REVIEWER_MESSAGE_FILE}."
        return 1
    fi

    raw=$(reviewer_trim "$(cat "$path")")
    rm -f "$path"

    read -r time fp hash <<< "$raw"

    if ! [[ "$time" =~ ^[0-9]{1,11}$ ]] || ! [[ "$fp" =~ ^[0-9a-f]{40}$ ]] || ! [[ "$hash" =~ ^[0-9a-f]{40}$ ]]; then
        REVIEWER_BINDING_PROBLEM="The recorded approval of the message is malformed. Spawn the reviewer again."
        return 1
    fi

    local age=$(( $(date +%s) - time ))
    if [ "$age" -lt 0 ] || [ "$age" -ge "$timeout" ]; then
        REVIEWER_BINDING_PROBLEM="The reviewer's approval of the message is ${age}s old and has expired. Spawn the reviewer again."
        return 1
    fi

    local current
    current=$(reviewer_index_fingerprint)
    if [ "$fp" != "$current" ]; then
        REVIEWER_BINDING_PROBLEM="The staged content changed after the reviewer approved the message. Spawn the reviewer again."
        return 1
    fi

    local actual
    actual=$(reviewer_message_hash "$msg_file")
    if [ "$actual" != "$hash" ]; then
        REVIEWER_BINDING_PROBLEM="This is not the message the reviewer approved (approved ${hash:0:12}, this one ${actual:0:12}). Commit exactly the reviewed message with git commit -F ${REVIEWER_MESSAGE_FILE}, or have the reviewer review this one. The approval is spent, so a fresh review is needed."
        return 1
    fi

    return 0
}

# Trim leading and trailing whitespace only, matching JS .trim() semantics.
#
# $(cat) alone strips just trailing newlines, so a leading space survives into the
# regex and fails it. `tr -d '[:space:]'` overcorrects the other way: it also strips
# INTERIOR whitespace, so "1788 387445" would collapse into a valid-looking
# timestamp. Both were real divergences between the two layers.
reviewer_trim() {
    local s="$1"
    s="${s#"${s%%[![:space:]]*}"}"
    printf '%s' "${s%"${s##*[![:space:]]}"}"
}

# reviewer_validate_approval <approval_file> <timeout_seconds> [consume]
#   consume=1 (default) — on success the flag is deleted, so one approval buys one
#                         commit. This is what the git hook wants.
#   consume=0           — validate without deleting. Layer 1 runs BEFORE git commit,
#                         so if it consumed the flag the commit that follows would
#                         fail with "no approval found". An advisory check must not
#                         destroy the thing the gate is about to check.
#
#   0 = approved
#   1 = rejected. A rejected flag is ALWAYS deleted regardless of `consume`: it is
#       invalid, and leaving it on disk lets it be silently retried.
reviewer_validate_approval() {
    local approval_file="$1"
    local timeout="${2:-300}"
    local consume="${3:-1}"

    if [ ! -f "$approval_file" ]; then
        echo -e "${RED}❌ BLOCKED: No reviewer agent approval found${NC}"
        echo "   For AI-generated changes: spawn the reviewer agent and get APPROVE"
        echo "   For your own changes: USER_COMMIT=1 git commit -m \"message\""
        return 1
    fi

    local raw approval_time approval_rest approval_tree approval_message
    REVIEWER_APPROVED_MESSAGE_HASH=""
    raw=$(reviewer_trim "$(cat "$approval_file")")

    # Split on whitespace runs: field 1 is the timestamp, field 2 the index fingerprint, field 3
    # the message hash. Field 2 absent => v1 flag; field 3 absent => v2 flag.
    approval_time="${raw%%[[:space:]]*}"
    if [ "$raw" = "$approval_time" ]; then
        approval_rest=""
    else
        approval_rest=$(reviewer_trim "${raw#*[[:space:]]}")
    fi
    approval_tree="${approval_rest%%[[:space:]]*}"
    if [ "$approval_rest" = "$approval_tree" ]; then
        approval_message=""
    else
        approval_message=$(reviewer_trim "${approval_rest#*[[:space:]]}")
    fi

    # Reject non-numeric before arithmetic: $(()) on garbage yields 0, which reads
    # as a brand-new approval rather than an invalid one. The regex also closes
    # parseInt leniency on the JS side — parseInt('1756800000junk') is a valid-looking
    # timestamp, so both layers require plain digits.
    if ! [[ "$approval_time" =~ ^[0-9]{1,11}$ ]] || [ "$approval_time" -le 0 ]; then
        echo -e "${RED}❌ BLOCKED: Approval flag is corrupted (invalid timestamp)${NC}"
        echo "   Value was: '${approval_time}'"
        echo "   Getting a fresh approval is required"
        rm -f "$approval_file"
        return 1
    fi

    # Distinct message from a mismatch below: the remedies are different, and a
    # generic "invalid flag" costs someone a confused debugging session.
    if [ -z "$approval_tree" ]; then
        echo -e "${RED}❌ BLOCKED: Approval flag has no tree fingerprint${NC}"
        echo "   This is the pre-binding (v1) format, which cannot prove the approval"
        echo "   was for the content you are committing."
        echo "   Fix: update claude-code-reviewer, then re-run the reviewer agent."
        rm -f "$approval_file"
        return 1
    fi

    if ! [[ "$approval_tree" =~ ^[0-9a-f]{40}$ ]]; then
        echo -e "${RED}❌ BLOCKED: Approval flag fingerprint is malformed${NC}"
        echo "   Expected 40 hex characters, got: '${approval_tree}'"
        rm -f "$approval_file"
        return 1
    fi

    if [ -z "$approval_message" ]; then
        echo -e "${RED}❌ BLOCKED: Approval flag has no commit message hash${NC}"
        echo "   This is the pre-message-binding (v2) format. The reviewer must now read the"
        echo "   commit message too, so the approval can say which message it covers."
        echo "   Fix: write the proposed message to ${REVIEWER_MESSAGE_FILE}, re-run the reviewer,"
        echo "   and have it write: <timestamp> <fingerprint> <message-hash>."
        rm -f "$approval_file"
        return 1
    fi

    if ! [[ "$approval_message" =~ ^[0-9a-f]{40}$ ]]; then
        echo -e "${RED}❌ BLOCKED: Approval flag message hash is malformed${NC}"
        echo "   Expected 40 hex characters, got: '${approval_message}'"
        rm -f "$approval_file"
        return 1
    fi

    local current_tree
    current_tree=$(reviewer_index_fingerprint)
    if [ -z "$current_tree" ]; then
        echo -e "${RED}❌ BLOCKED: Could not fingerprint the git index${NC}"
        echo "   Refusing to approve a commit whose content cannot be verified."
        rm -f "$approval_file"
        return 1
    fi

    if [ "$approval_tree" != "$current_tree" ]; then
        echo -e "${RED}❌ BLOCKED: Approval does not match the staged changes${NC}"
        echo "   Approved:  ${approval_tree}"
        echo "   Staged:    ${current_tree}"
        echo "   The staged content changed after the review. Re-run the reviewer"
        echo "   agent so the approval covers what you are actually committing."
        rm -f "$approval_file"
        return 1
    fi

    local current_time time_diff
    current_time=$(date +%s)
    time_diff=$((current_time - approval_time))

    # Two-sided. Without the lower bound a future-dated flag yields a negative diff,
    # passes the upper bound, and never expires.
    if [ "$time_diff" -lt 0 ]; then
        echo -e "${RED}❌ BLOCKED: Approval flag is dated in the future (${time_diff}s)${NC}"
        echo "   A future timestamp would never expire — rejecting"
        rm -f "$approval_file"
        return 1
    fi

    if [ "$time_diff" -ge "$timeout" ]; then
        echo -e "${RED}❌ BLOCKED: Reviewer approval expired (${time_diff}s old)${NC}"
        echo "   Spawn the reviewer agent again and get fresh approval"
        rm -f "$approval_file"
        return 1
    fi

    echo -e "${GREEN}✅ Reviewer agent approved (${time_diff}s ago, tree ${current_tree:0:12}, message ${approval_message:0:12})${NC}"
    REVIEWER_APPROVED_MESSAGE_HASH="$approval_message"
    [ "$consume" = "1" ] && rm -f "$approval_file"
    return 0
}

# Executed rather than sourced: run the check and exit with its status.
# ${BASH_SOURCE[0]} != $0 when sourced.
if [ "${BASH_SOURCE[0]}" = "$0" ]; then
    case "${1:-check}" in
        check)
            REPO_ROOT=$(git rev-parse --show-toplevel 2>/dev/null || pwd)
            reviewer_validate_approval "${2:-$REPO_ROOT/reviewer-approved}" "${3:-300}" 1
            exit $?
            ;;
        peek)
            # Non-consuming. Layer 1 uses this: it must not spend the approval that
            # the git hook is about to require.
            REPO_ROOT=$(git rev-parse --show-toplevel 2>/dev/null || pwd)
            reviewer_validate_approval "${2:-$REPO_ROOT/reviewer-approved}" "${3:-300}" 0
            exit $?
            ;;
        fingerprint)
            reviewer_index_fingerprint
            exit $?
            ;;
        message-hash)
            # What the reviewer runs, last, to put the hash of the message it read into the flag.
            REPO_ROOT=$(git rev-parse --show-toplevel 2>/dev/null || pwd)
            reviewer_message_hash "${2:-$REPO_ROOT/$REVIEWER_MESSAGE_FILE}"
            exit $?
            ;;
        version)
            echo "$REVIEWER_APPROVAL_FORMAT_VERSION"
            exit 0
            ;;
        *)
            echo "usage: approval.sh {check|peek [file] [timeout]|fingerprint|message-hash [file]|version}" >&2
            exit 64
            ;;
    esac
fi
