# ci/ (fork-only)

These files exist only on the fork's `main` branch and never go into pull requests to upstream.

- `.github/workflows/ci.yml` (next to this folder): required checks `test (20)`, `test (26)` and `smoke`.
- `tier.sh` prints `HIGH` or `LIGHT` for a change from its changed paths; `tier.test.sh` tests it.
- `smoke.js` starts a built app over the Chrome DevTools Protocol, checks the window title, `window.dt.scan`
  and one small scan. It uses only Node built-ins.
- `null-app/` is an Electron app with no window. `smoke.js` must fail on it with `reason=no-page-target`,
  which proves the smoke test can fail.
- Run the PR-leak check before opening an upstream pull request: no path under `.github/` or `ci/` may appear.
