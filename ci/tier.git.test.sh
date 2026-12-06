#!/usr/bin/env bash
# Test of ci/tier.sh through a real git repo (the --stdin test never runs the git layer).
# TIER_SH may point at a mutated copy (used for the mutant run).
set -uo pipefail
here=$(cd "$(dirname "$0")" && pwd)
tier=${TIER_SH:-$here/tier.sh}
work=$(mktemp -d "${TMPDIR:-/tmp}/tier-git.XXXXXX")
fail=0
g() { git -C "$work" -c user.name=t -c user.email=t@example.invalid -c commit.gpgsign=false "$@"; }

g init -q -b main
mkdir -p "$work/src/main" "$work/test"
printf 'console.log("a line long enough for rename detection");\nconsole.log("second line");\nconsole.log("third line");\n' > "$work/src/main/x.js"
printf 'plain\n' > "$work/README.md"
g add -A
g commit -q -m base

check() { # name expected
  local out first
  out=$(cd "$work" && bash "$tier" main) || { echo "FAIL $1: tier.sh exited non-zero"; fail=1; return; }
  first=$(printf '%s\n' "$out" | head -n 1)
  if [ "$first" = "$2" ]; then echo "ok   $1 -> $first"; else echo "FAIL $1: expected $2, got $first"; fail=1; fi
}
branch() { g checkout -q main; g checkout -q -b "$1"; }

branch case-a
g mv src/main/x.js test/x.js
g commit -q -m a
# with rename detection only test/x.js would show (LIGHT); --no-renames also lists the old src/ path
check "rename out of src/ (into test/) is HIGH" HIGH

branch case-b
printf 'x\n' > "$work/src/main/ünï.js"
g add -A
g commit -q -m b
check "non-ASCII name under src/ is HIGH" HIGH

branch case-c
printf 'changed\n' > "$work/README.md"
g commit -q -a -m c
check "control: README.md only is LIGHT" LIGHT

branch case-d
printf 'x\n' > "$work/src/main/plain.js"
g add -A
g commit -q -m d
check "control: plain src file is HIGH" HIGH

branch case-e
nl=$'test/a\nsrc/b.js'
mkdir -p "$work/test/a"$'\n'"src"
printf 'x\n' > "$work/$nl"
g add -A
g commit -q -m e
# the control must really contain the newline name (an empty diff would be LIGHT for the wrong reason)
[ "$(g diff --no-renames --name-only -z main...HEAD | tr -d '\0' | wc -l | tr -d ' ')" = 1 ] || { echo "FAIL case-e setup: newline name not in diff"; fail=1; }
check "control: newline in a test/ name stays LIGHT" LIGHT

branch case-f
printf 'x\n' > "$work/src/q\"uote.js"
g add -A
g commit -q -m f
check "control: quote in a src/ name is HIGH" HIGH

branch case-g
mkdir -p "$work/src/n"
printf 'x\n' > "$work/src/n/a"$'\n'"b.js"
g add -A
g commit -q -m g
check "control: newline in a src/ name is HIGH" HIGH

[ "$fail" -eq 0 ] && echo "tier.git.test.sh: all ok" || echo "tier.git.test.sh: FAILED"
exit "$fail"
