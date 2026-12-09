#!/usr/bin/env bash
# Tests for the two hooks: hooks/commit-needs-issue.sh and .githooks/pre-push.
# Each case feeds the hook an input and checks its exit status. Uses a throwaway
# git repo for the push cases. Run by `npm run check`.
set -u
cd "$(dirname "$0")/.." || exit 2
ROOT="$(pwd)"
fails=0
check() { # $1 = name, $2 = expected status, $3 = actual status
  if [ "$2" = "$3" ]; then echo "  ok    $1"; else echo "  FAIL  $1 (exit $3, expected $2)"; fails=$((fails + 1)); fi
}

echo "commit-needs-issue"
hook() { printf '{"tool_input":{"command":%s}}' "$(printf '%s' "$1" | jq -Rs .)" | "$ROOT/hooks/commit-needs-issue.sh" 2>/dev/null; echo $?; }
if command -v jq >/dev/null 2>&1; then
  check "not a commit passes"                 0 "$(hook 'git status')"
  check "a grep that mentions git commit"     0 "$(hook 'grep -r "git commit" docs')"
  check "commit with no issue is refused"     2 "$(hook 'git commit -m "tidy up"')"
  check "commit naming an issue passes"       0 "$(hook 'git commit -m "tidy up (#12)"')"
  check "git -C dir commit is still a commit" 2 "$(hook 'git -C /tmp/x commit -m "tidy up"')"
  check "No-Issue trailer passes"             0 "$(hook 'git commit -m "tidy up" -m "No-Issue: waived for typo fixes"')"
  check "git log is not a commit"             0 "$(hook 'git log --oneline -5')"
  check "git -c key=value commit"             2 "$(hook 'git -c user.name=x commit -m "tidy up"')"
  check "--amend passes"                      0 "$(hook 'git commit --amend --no-edit')"
else
  echo "  skip  jq is not installed"
fi

echo "pre-push"
T="$(mktemp -d)"
trap 'rm -rf "$T"' EXIT
printf '# words that must not be published\nsecretword\n' > "$T/words"
git init -q "$T/repo"
git -C "$T/repo" -c user.name=t -c user.email=t@example.invalid commit -q --allow-empty -m "first"
base="$(git -C "$T/repo" rev-parse HEAD)"
commit() { # $1 = file content, $2 = message
  printf '%s\n' "$1" > "$T/repo/file.txt"
  git -C "$T/repo" add file.txt
  git -C "$T/repo" -c user.name=t -c user.email=t@example.invalid commit -q -m "$2"
  git -C "$T/repo" rev-parse HEAD
}
push() { # $1 = old sha, $2 = new sha, $3 = word list
  (cd "$T/repo" && printf 'refs/heads/main %s refs/heads/main %s\n' "$2" "$1" | PRIVATE_WORDS_FILE="$3" "$ROOT/.githooks/pre-push" origin url >/dev/null 2>&1; echo $?)
}
clean="$(commit 'nothing to see' 'a clean change')"
check "clean commit passes"                 0 "$(push "$base" "$clean" "$T/words")"
inline="$(commit 'the SecretWord is here' 'another change')"
check "private word in an added line"       1 "$(push "$clean" "$inline" "$T/words")"
removed="$(commit 'nothing to see' 'take it out again')"
check "a commit that only removes the word" 0 "$(push "$inline" "$removed" "$T/words")"
msg="$(commit 'still nothing' 'mention secretword in the message')"
check "private word in a commit message"    1 "$(push "$removed" "$msg" "$T/words")"
check "no word list: passes with a notice"  0 "$(push "$base" "$msg" "$T/absent")"
check "new branch: checks every new commit" 1 "$(push 0000000000000000000000000000000000000000 "$msg" "$T/words")"

[ "$fails" -eq 0 ] && echo "test-hooks: all passed"
exit $((fails > 0))
