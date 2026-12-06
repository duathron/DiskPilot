#!/usr/bin/env bash
# Path filter: prints HIGH or LIGHT, then the paths that decided it.
# Usage: ci/tier.sh <base-ref>      (paths from git diff <base-ref>...HEAD)
#        ci/tier.sh --stdin         (paths, one per line, from stdin; used by tier.test.sh)
# Names are read NUL-separated and matched one by one, so a newline, a quote or a
# non-ASCII byte in a name cannot change the result. --no-renames lists a rename as
# a delete plus an add, so the old path of a file moved out of a HIGH folder counts.
set -euo pipefail

if [ "${1:-}" = "--stdin" ]; then
  source_paths() { tr '\n' '\0'; }
elif [ -n "${1:-}" ]; then
  base=$1
  source_paths() { git -c core.quotepath=false diff --no-renames --name-only -z "$base"...HEAD; }
else
  echo "usage: tier.sh <base-ref> | --stdin" >&2
  exit 2
fi

pattern='^(src/|scripts/|package\.json$|package-lock\.json$|yarn\.lock$|\.github/|ci/)'
# pipefail makes a failing git fail the script.
hits=$(source_paths | while IFS= read -r -d '' p; do
  if [[ $p =~ $pattern ]]; then printf '%s\n' "$p"; fi
done)

if [ -n "$hits" ]; then
  echo HIGH
  printf '%s\n' "$hits"
else
  echo LIGHT
fi
