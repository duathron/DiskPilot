'use strict';
// Live scan, renderer side: the pure gate rules, the live state, the live layout and tiles,
// the snapshot intake and the handover to the full result.
const test   = require('node:test');
const assert = require('node:assert/strict');
const path   = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.join(__dirname, '..');
const JS   = pathToFileURL(path.join(ROOT, 'src/renderer/js') + '/').href;

require('./registerEsmHooks.js');

let liveView;
test.before(async () => {
  liveView = await import(JS + 'liveView.js');
});

// ── Task 7: the pure gate ─────────────────────────────────────────────────────
test('shouldGoLive: switches at 300 ms and not before', () => {
  assert.equal(liveView.shouldGoLive({ elapsedMs: 299, children: [1], live: false }), false);
  assert.equal(liveView.shouldGoLive({ elapsedMs: 300, children: [1], live: false }), true);
  assert.equal(liveView.LIVE_MIN_DELAY_MS, 300);
});

test('shouldGoLive: an empty or missing children list never switches', () => {
  assert.equal(liveView.shouldGoLive({ elapsedMs: 300, children: [1], live: false }), true, 'control: a non-empty list switches');
  const go = (children) => {
    let r;
    assert.doesNotThrow(() => { r = liveView.shouldGoLive({ elapsedMs: 5000, children, live: false }); }, String(children));
    return r;
  };
  assert.equal(go([]), false);
  assert.equal(go(undefined), false);
  assert.equal(go(null), false);
  assert.equal(go('abc'), false);
  assert.equal(go({ length: 3 }), false);
});

test('shouldGoLive: already live does not switch again', () => {
  assert.equal(liveView.shouldGoLive({ elapsedMs: 5000, children: [1], live: false }), true, 'control: not yet live');
  assert.equal(liveView.shouldGoLive({ elapsedMs: 5000, children: [1], live: true }), false);
});

test('liveViewPath: snapshot live root wins, else the single-child rule on a finished tree, else null', () => {
  const f = (p) => ({ path: p, isDir: false, children: null });
  const d = (p, children) => ({ path: p, isDir: true, children });
  const one = d('/r', [d('/r/only', [f('/r/only/x')])]);
  const lvp = liveView.liveViewPath;
  assert.equal(lvp({ snapshotLiveRoot: '/r/only', tree: null, partial: false, rootPath: '/r' }), '/r/only');
  assert.equal(lvp({ snapshotLiveRoot: '/r', tree: one, partial: false, rootPath: '/r' }), null);
  assert.equal(lvp({ snapshotLiveRoot: undefined, tree: one, partial: false, rootPath: '/r' }), '/r/only');
  assert.equal(lvp({ snapshotLiveRoot: undefined, tree: d('/r', [d('/r/a', []), d('/r/b', [])]), partial: false, rootPath: '/r' }), null);
  assert.equal(lvp({ snapshotLiveRoot: undefined, tree: d('/r', [f('/r/only')]), partial: false, rootPath: '/r' }), null);
  assert.equal(lvp({ snapshotLiveRoot: undefined, tree: one, partial: true, rootPath: '/r' }), null);
  assert.equal(lvp({ snapshotLiveRoot: '', tree: one, partial: false, rootPath: '/r' }), '/r/only');
  assert.equal(lvp({ snapshotLiveRoot: '', tree: d('/r', [d('/r/a', []), d('/r/b', [])]), partial: false, rootPath: '/r' }), null);
  assert.equal(lvp({ snapshotLiveRoot: undefined, tree: null, partial: false, rootPath: '/r' }), null);
});
