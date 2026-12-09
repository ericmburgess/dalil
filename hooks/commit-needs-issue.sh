#!/usr/bin/env bash
# Claude Code PreToolUse hook (matcher: Bash): every `git commit` names an issue
# or says why it has none. Registered in ../.claude/settings.json; see CLAUDE.md.
#
# Passes (exit 0) when the command is not a git commit, is `--amend` (the original
# already passed), or its text carries `#<n>` or a `No-Issue:` trailer. Otherwise
# exit 2: Claude Code drops that one tool call and feeds stderr back to Claude,
# who either opens the issue or -- only when the maintainer has waived it --
# re-runs with
#     No-Issue: <what the maintainer said>
# Never blocks a person's own shell: hooks see only Claude's tool calls.
# Reads the hook's JSON on stdin; needs only jq.
set -u

input="$(cat)"
if command -v jq >/dev/null 2>&1; then
  cmd="$(printf '%s' "$input" | jq -r '.tool_input.command // empty' 2>/dev/null)"
else
  cmd="$input" # degraded: match against the raw JSON (markers survive escaping)
fi
[ -n "$cmd" ] || exit 0

# `git commit`, allowing global options and their values between (`git -C dir commit`).
printf '%s' "$cmd" | grep -Eq '(^|[^[:alnum:]_./-])git([[:space:]]+-[^[:space:]]+([[:space:]]+[^-[:space:]][^[:space:]]*)?)*[[:space:]]+commit([[:space:]]|$)' || exit 0
printf '%s' "$cmd" | grep -Eq -- '(^|[[:space:]])--amend([[:space:]]|$)' && exit 0
printf '%s' "$cmd" | grep -Eq '#[0-9]+' && exit 0
printf '%s' "$cmd" | grep -Eq '(^|[^[:alnum:]])No-Issue:' && exit 0

cat >&2 <<'MSG'
commit-needs-issue: this commit message names no GitHub issue.
Every task gets an issue unless the maintainer explicitly said otherwise (CLAUDE.md).
  - Normally: open the issue first (gh issue create), then reference it (#NNN).
  - Only if the maintainer waived it for this change, add a trailer and re-run:
        No-Issue: <what the maintainer said>
MSG
exit 2
