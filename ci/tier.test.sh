#!/usr/bin/env bash
# Test for ci/tier.sh. TIER_SH may point at a mutated copy (used for the mutant run).
set -uo pipefail
here=$(cd "$(dirname "$0")" && pwd)
tier=${TIER_SH:-$here/tier.sh}
fail=0

check() { # name expected input
  local out first
  out=$(printf '%s' "$3" | bash "$tier" --stdin) || { echo "FAIL $1: tier.sh exited non-zero"; fail=1; return; }
  first=$(printf '%s\n' "$out" | head -n 1)
  if [ "$first" = "$2" ]; then echo "ok   $1 -> $first"; else echo "FAIL $1: expected $2, got $first"; fail=1; fi
}

check "only test/ is LIGHT" LIGHT $'test/escape.test.js\ntest/ipcHandlers.test.js\n'
check "renderer file is HIGH" HIGH $'test/escape.test.js\nsrc/renderer/js/duplicates.js\n'
check "empty diff is LIGHT" LIGHT ''
check "package.json is HIGH" HIGH $'package.json\n'
check "workflow is HIGH" HIGH $'.github/workflows/ci.yml\n'
check "ci/ is HIGH" HIGH $'ci/smoke.js\n'
check "docs only is LIGHT" LIGHT $'README.md\ndocs/a.md\n'

# the deciding paths are printed
out=$(printf 'test/a.js\nsrc/main/x.js\n' | bash "$tier" --stdin)
if printf '%s\n' "$out" | grep -qx 'src/main/x.js'; then echo "ok   deciding path printed"; else echo "FAIL deciding path not printed"; fail=1; fi

[ "$fail" -eq 0 ] && echo "tier.test.sh: all ok" || echo "tier.test.sh: FAILED"
exit "$fail"
