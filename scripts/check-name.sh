#!/bin/bash
# Fails if the tool's name is written anywhere but the files listed here. The name is
# provisional; this keeps a rename to these few files. The name itself is read from
# name.ts so that this script does not contain it.
set -u
cd "$(dirname "$0")/.." || exit 2

NAME="$(sed -n "s/^export const APP_NAME = '\(.*\)';$/\1/p" name.ts)"
[ -n "$NAME" ] || { echo "check-name: could not read APP_NAME from name.ts"; exit 2; }

ALLOWED="name.ts package.json package-lock.json .mcp.json README.md"

bad=0
while IFS= read -r file; do
  case " $ALLOWED " in *" $file "*) continue ;; esac
  if hits="$(grep -n -i -I -- "$NAME" "$file")"; then
    echo "$file names the tool directly; use APP_NAME from name.ts instead:"
    printf '%s\n' "$hits" | sed 's/^/  /'
    bad=1
  fi
done < <(git ls-files -co --exclude-standard)

[ "$bad" -eq 0 ] && echo "check-name: \"$NAME\" appears only in: $ALLOWED"
exit "$bad"
