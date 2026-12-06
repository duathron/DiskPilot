# ci/ (fork-only)

These files exist only on the fork's `main` branch and never go into pull requests to upstream.

- `.github/workflows/ci.yml` (next to this folder): required checks `test (20)`, `test (26)` and `smoke`.
- `tier.sh` prints `HIGH` or `LIGHT` for a change from its changed paths. It is an allow-list: LIGHT only if every path is under `test/` or `screenshots/` or is `README.md`; anything else (unknown roots, dotfiles, `docs/`, `assets/`, `LICENSE`) is HIGH. `tier.test.sh` tests it with paths on stdin, `tier.git.test.sh` through a real throwaway git repo (rename out of `src/`, non-ASCII, quote and newline in names).
- `smoke.js` starts a built app over the Chrome DevTools Protocol, checks the window title, `window.dt.scan`
  and one small scan whose `nodeCount` must equal the node count of its own fixture. It uses only Node built-ins.
- `null-app/` is an Electron app with six modes (`NULL_APP_MODE`: none, title, title-dt, no-dt, scan-error, empty-scan).
  `null-app/fake-cdp.js` is a fake app without Electron (`FAKE_CDP_MODE`: ws-stall, eval-stall, scan-stall), and `/usr/bin/false` is the
  app that exits at start. `smoke.js` must fail on each with one named reason, which proves the smoke test can fail.
- `smoke.signal.test.sh` checks that a SIGTERM to `smoke.js` also ends the app it started (own process group).
- Run the PR-leak check before opening an upstream pull request: no path under `.github/` or `ci/` may appear.
- CI installs with `yarn install --frozen-lockfile` (yarn 1.22.22 via `npx`); `package-lock.json` is stale upstream and is not used.
