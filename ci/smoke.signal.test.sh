#!/usr/bin/env bash
# Test: a SIGTERM to smoke.js must end the app it started (its own process group).
# Starts smoke.js on ci/null-app/fake-cdp.js (eval-stall, long deadlines), waits until the fake
# app exists, sends SIGTERM to smoke.js, and fails if the fake app is still there 5 s later.
# SMOKE_JS may point at a mutated copy (used for the mutant run).
set -uo pipefail
here=$(cd "$(dirname "$0")" && pwd)
smoke=${SMOKE_JS:-$here/smoke.js}
marker="signal-marker-$$-$RANDOM"
# The fake app is started as: <binary> --remote-debugging-port=N --user-data-dir=D <marker>.
# smoke.js itself has no --remote-debugging-port in its command line, so this matches only the fake app.
pat="remote-debugging-port=[0-9]+ --user-data-dir=.* ${marker}\$"

FAKE_CDP_MODE=eval-stall SMOKE_CDP_TIMEOUT_MS=120000 SMOKE_PAGE_TIMEOUT_MS=120000 \
  node "$smoke" "$here/null-app/fake-cdp.js" "$marker" > /dev/null 2>&1 &
smoke_pid=$!

fake_pids() { pgrep -f "$pat" || true; }

end_marker_processes() { # clean up only processes of this run (unique marker)
  local p
  for p in $(fake_pids); do kill "$p" 2> /dev/null; done
  kill "$smoke_pid" 2> /dev/null
}

deadline=$((SECONDS + 10))
while [ -z "$(fake_pids)" ]; do
  if [ "$SECONDS" -ge "$deadline" ]; then
    echo "FAIL fake app did not start within 10 s"
    end_marker_processes
    exit 1
  fi
  sleep 0.1
done
echo "ok   fake app running (pid $(fake_pids | head -n 1))"

kill -TERM "$smoke_pid"

deadline=$((SECONDS + 5))
while [ -n "$(fake_pids)" ]; do
  if [ "$SECONDS" -ge "$deadline" ]; then
    echo "FAIL fake app still running 5 s after SIGTERM to smoke.js (pid(s): $(fake_pids | tr '\n' ' '))"
    end_marker_processes
    exit 1
  fi
  sleep 0.1
done
echo "ok   fake app gone after SIGTERM to smoke.js"
wait "$smoke_pid" 2> /dev/null
echo "smoke.signal.test.sh: all ok"
