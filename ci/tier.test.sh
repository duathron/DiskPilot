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

# LIGHT: only test/, README.md, screenshots/
check "test/ only is LIGHT" LIGHT $'test/escape.test.js\ntest/ipcHandlers.test.js\n'
check "test/a.test.js is LIGHT" LIGHT $'test/a.test.js\n'
check "README.md is LIGHT" LIGHT $'README.md\n'
check "screenshots/ is LIGHT" LIGHT $'screenshots/x.png\n'
check "mix of the three allowed is LIGHT" LIGHT $'test/a.test.js\nREADME.md\nscreenshots/x.png\n'
check "empty diff is LIGHT" LIGHT ''
# HIGH: everything else
check "test/ plus one src/ path is HIGH" HIGH $'test/escape.test.js\nsrc/renderer/js/duplicates.js\n'
check "src/ is HIGH" HIGH $'src/main/x.js\n'
check "package.json is HIGH" HIGH $'package.json\n'
check "workflow is HIGH" HIGH $'.github/workflows/ci.yml\n'
check "ci/ is HIGH" HIGH $'ci/smoke.js\n'
check "assets/ is HIGH" HIGH $'assets/icon.png\n'
check "INSTALL_GUIDE.md is HIGH" HIGH $'INSTALL_GUIDE.md\n'
check ".npmrc is HIGH" HIGH $'.npmrc\n'
check ".yarnrc is HIGH" HIGH $'.yarnrc\n'
check "docs/ is HIGH" HIGH $'docs/index.html\n'
check "LICENSE is HIGH" HIGH $'LICENSE\n'
check "unknown new root is HIGH" HIGH $'foo/bar.txt\n'
check "test/ must be at the start (src/test/) is HIGH" HIGH $'src/test/a.js\n'
check "README.md must be the whole name is HIGH" HIGH $'README.md.bak\n'
check "screenshots/ must be at the start is HIGH" HIGH $'foo/screenshots/a.png\n'
# --stdin without a trailing newline keeps the last path
check "last path without trailing newline is HIGH" HIGH 'src/main/x.js'
check "test/ then last path without newline is HIGH" HIGH $'test/a.js\nsrc/main/x.js'
check "last allowed path without newline is LIGHT" LIGHT 'test/a.js'

# the deciding paths are printed
out=$(printf 'test/a.js\nsrc/main/x.js\n' | bash "$tier" --stdin)
if printf '%s\n' "$out" | grep -qx 'src/main/x.js'; then echo "ok   deciding path printed"; else echo "FAIL deciding path not printed"; fail=1; fi

[ "$fail" -eq 0 ] && echo "tier.test.sh: all ok" || echo "tier.test.sh: FAILED"
exit "$fail"
