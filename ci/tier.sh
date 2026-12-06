#!/usr/bin/env bash
# Path filter: prints HIGH or LIGHT, then (for HIGH) the first path that decided it.
# Usage: ci/tier.sh <base-ref>      (paths from git diff <base-ref>...HEAD)
#        ci/tier.sh --stdin         (paths, one per line, from stdin; used by tier.test.sh)
# Allow-list: LIGHT only if EVERY changed path is under test/, screenshots/ or is README.md.
# Every other path (unknown roots, dotfiles, docs/, assets/, LICENSE ...) makes it HIGH, so a
# new root cannot slip through as LIGHT. An empty change list is LIGHT.
# Names are read NUL-separated and matched one by one, so a newline, a quote or a
# non-ASCII byte in a name cannot change the result. --no-renames lists a rename as
# a delete plus an add, so the old path of a file moved out of a HIGH folder counts.
set -euo pipefail

if [ "${1:-}" = "--stdin" ]; then
  source_paths() { tr '\n' '\0'; }
elif [ -n "${1:-}" ]; then
  base=$1
  source_paths() { git diff --no-renames --name-only -z "$base"...HEAD; }
else
  echo "usage: tier.sh <base-ref> | --stdin" >&2
  exit 2
fi

allow='(^test/|^README\.md$|^screenshots/)'
# Prints "x<path>" for the first path that is not allowed, nothing when all are allowed.
# "|| [ -n "$p" ]" keeps a last path that has no terminator (stdin without a final newline).
# pipefail makes a failing git fail the script.
hit=$(source_paths | {
  first=
  while IFS= read -r -d '' p || [ -n "$p" ]; do
    if [ -z "$first" ] && ! [[ $p =~ $allow ]]; then first=$p; printf 'x%s' "$p"; fi
  done
})

if [ -n "$hit" ]; then
  echo HIGH
  printf '%s\n' "${hit#x}"
else
  echo LIGHT
fi
