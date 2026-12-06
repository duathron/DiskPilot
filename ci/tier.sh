#!/usr/bin/env bash
# Path filter: prints HIGH or LIGHT, then the paths that decided it.
# Usage: ci/tier.sh <base-ref>      (paths from git diff --name-only <base-ref>...HEAD)
#        ci/tier.sh --stdin         (paths, one per line, from stdin; used by the test)
set -euo pipefail

if [ "${1:-}" = "--stdin" ]; then
  paths=$(cat)
elif [ -n "${1:-}" ]; then
  paths=$(git diff --name-only "$1"...HEAD)
else
  echo "usage: tier.sh <base-ref> | --stdin" >&2
  exit 2
fi

pattern='^(src/|scripts/|package\.json$|package-lock\.json$|yarn\.lock$|\.github/|ci/)'
hits=$(printf '%s\n' "$paths" | grep -E "$pattern" || true)

if [ -n "$hits" ]; then
  echo HIGH
  printf '%s\n' "$hits"
else
  echo LIGHT
fi
