'use strict';
// Live scan, renderer side: the pure gate rules, the live state, the live layout and tiles,
// the snapshot intake and the handover to the full result.
const test   = require('node:test');
const assert = require('node:assert/strict');
const path   = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT  = path.join(__dirname, '..');
const JS    = pathToFileURL(path.join(ROOT, 'src/renderer/js') + '/').href;
const STUBS = pathToFileURL(path.join(__dirname, 'stubs') + '/').href;

require('./registerEsmHooks.js');

// ── fake DOM ──────────────────────────────────────────────────────────────────
class FakeEl {
  constructor(tag) {
    this.tag = tag; this.children = []; this.listeners = {}; this.style = {}; this.attrs = {};
    this.classes = new Set(); this._text = ''; this.dataset = {}; this.disabled = false; this.parent = null;
    const self = this;
    this.classList = {
      add: (...c) => c.forEach(x => self.classes.add(x)),
      remove: (...c) => c.forEach(x => self.classes.delete(x)),
      toggle: (c, on) => { if (on === undefined ? !self.classes.has(c) : on) self.classes.add(c); else self.classes.delete(c); },
      contains: c => self.classes.has(c),
    };
  }
  get className() { return [...this.classes].join(' '); }
  set className(v) { this.classes = new Set(String(v).split(/\s+/).filter(Boolean)); }
  get textContent() { return this._text; }
  set textContent(v) { this._text = String(v); this.children = []; }
  get innerHTML() { return ''; }
  set innerHTML(v) { this.children = []; this._text = ''; }
  appendChild(c) { c.parent = this; this.children.push(c); return c; }
  removeChild(c) { this.children = this.children.filter(x => x !== c); c.parent = null; return c; }
  remove() { if (this.parent) this.parent.removeChild(this); }
  setAttribute(k, v) { this.attrs[k] = v; }
  removeAttribute(k) { delete this.attrs[k]; }
  addEventListener(t, fn) { (this.listeners[t] ??= []).push(fn); }
  querySelector() { return null; }
  getBoundingClientRect() { return { width: 800, height: 600, left: 0, top: 0, right: 800, bottom: 600 }; }
  fire(type, over = {}) {
    const e = { type, defaultPrevented: false, stopped: false, button: 0, clientX: 10, clientY: 20,
      preventDefault() { this.defaultPrevented = true; }, stopPropagation() { this.stopped = true; }, target: this, ...over };
    for (const fn of this.listeners[type] || []) fn(e);
    return e;
  }
}
const tracked = [];
globalThis.document = {
  createElement: t => new FakeEl(t), createElementNS: (ns, t) => new FakeEl(t), getElementById: () => null, addEventListener() {},
};
globalThis.window = { innerWidth: 1000, innerHeight: 800, dt: { trackEvent(n, p) { tracked.push([n, p]); } } };
globalThis.sessionStorage = { setItem() {}, getItem() {} };

const walk = (n, pred, out = []) => { if (pred(n)) out.push(n); n.children.forEach(c => walk(c, pred, out)); return out; };
const hasCls = c => n => n.classes.has(c);

const observers = [];
globalThis.ResizeObserver = class { constructor(cb) { observers.push(cb); } observe() {} };

let liveView, scan, S, el, tm;
test.before(async () => {
  S = (await import(STUBS + 'state.js')).S;
  el = (await import(STUBS + 'elements.js')).el;
  scan = await import(JS + 'scan.js');
  liveView = await import(JS + 'liveView.js');
  tm = await import(JS + 'treemap.js');
});

const VIEW_BTNS = ['btnViewTree', 'btnViewTreemap', 'btnViewBarchart', 'btnViewPiechart'];
const VIEW_TITLES = ['Table view', 'Treemap view', 'Bar chart view', 'Pie chart view'];
function freshEls() {
  for (const k of ['scanHeader', 'stateScanning', 'stateEmpty', 'stateOnboarding', 'treeWrap', 'chartWrap', 'gridHeader',
    ...VIEW_BTNS, 'btnScan', 'btnRefresh', 'btnStop', 'btnExpandAll', 'btnCollapseAll', 'btnDelete', 'btnShowFinder']) el[k] = new FakeEl('div');
  VIEW_BTNS.forEach((k, i) => { el[k].title = VIEW_TITLES[i]; });
}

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

// ── Task 8: live state, scan header, disabled view buttons ────────────────────
const SOME_TREE = () => ({ name: 'r', path: '/r', isDir: true, size: 1, children: [] });

test("showState('live'): scan header and chart area visible, scanning panel and tree hidden, view buttons disabled, no view_change event", () => {
  freshEls();
  S.tree = null; S.currentView = 'barchart';
  tracked.length = 0;
  scan.showState('live');
  assert.equal(el.scanHeader.style.display, 'flex');
  assert.equal(el.stateScanning.style.display, 'none');
  assert.equal(el.chartWrap.style.display, 'flex');
  assert.equal(el.treeWrap.style.display, 'none');
  assert.equal(el.gridHeader.style.visibility, 'hidden');
  assert.equal(el.chartWrap.classes.has('is-live'), true);
  for (const k of VIEW_BTNS) assert.equal(el[k].disabled, true, k);
  assert.equal(S.currentView, 'barchart');
  assert.equal(tracked.filter(([n]) => n === 'view_change').length, 0);
  S.currentView = 'tree';
});

test('showState: scanning shows header and spinner panel but not the chart area', () => {
  freshEls();
  S.tree = null;
  scan.showState('live');
  assert.equal(el.chartWrap.classes.has('is-live'), true, 'control: live had the class');
  scan.showState('scanning');
  assert.equal(el.scanHeader.style.display, 'flex');
  assert.equal(el.stateScanning.style.display, 'flex');
  assert.equal(el.chartWrap.style.display, 'none');
  assert.equal(el.chartWrap.classes.has('is-live'), false);
});

test('showState: chart, tree and empty hide the scan header and drop the live class', () => {
  for (const s of ['chart', 'tree', 'empty']) {
    freshEls();
    S.tree = SOME_TREE();
    scan.showState('live');
    assert.equal(el.scanHeader.style.display, 'flex', 'control: live showed the header');
    assert.equal(el.chartWrap.classes.has('is-live'), true, 'control: live set the class');
    scan.showState(s);
    assert.equal(el.scanHeader.style.display, 'none', s);
    assert.equal(el.chartWrap.classes.has('is-live'), false, s);
    assert.equal(el.chartWrap.style.display, s === 'chart' ? 'flex' : 'none', s);
  }
  S.tree = null; S.currentView = 'tree';
});

test('setToolbarBusy: view buttons are disabled with the tooltip while busy and get their titles back', () => {
  freshEls();
  S.tree = SOME_TREE(); S.rootPath = '/r'; S.stopping = false;
  scan.setToolbarBusy(true);
  for (const k of VIEW_BTNS) { assert.equal(el[k].disabled, true, k); assert.equal(el[k].title, 'Available when the scan is done', k); }
  assert.equal(scan.VIEW_BUSY_TITLE, 'Available when the scan is done');
  scan.setToolbarBusy(true);
  S.stopping = true;
  scan.setToolbarBusy(true);
  VIEW_BTNS.forEach(k => assert.equal(el[k].title, 'Available when the scan is done', k));
  S.stopping = false;
  scan.setToolbarBusy(false);
  VIEW_BTNS.forEach((k, i) => { assert.equal(el[k].disabled, false, k); assert.equal(el[k].title, VIEW_TITLES[i], k); });
  // the restore leaves no entry behind: a title changed later survives the next busy round
  el.btnViewTree.title = 'Other title';
  scan.setToolbarBusy(true); scan.setToolbarBusy(true); scan.setToolbarBusy(false);
  assert.equal(el.btnViewTree.title, 'Other title');
  assert.equal(el.btnViewTreemap.title, 'Treemap view');
  S.tree = null;
});

// ── Task 9: live layout ───────────────────────────────────────────────────────
const kid = (name, state, bytes = 0) => ({ name, bytes, state });
const area = c => c.w * c.h;
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg || ''} ${a} vs ${b}`);
const byKey = (cells, k) => cells.find(c => c.key === k);

test('liveLayout: pending tiles all have the same area and sized tiles share the rest in proportion', () => {
  const cells = tm.liveLayout([kid('a', 'done', 3000), kid('b', 'done', 1000), kid('p1', 'pending'), kid('p2', 'pending')], 800, 600);
  assert.equal(cells.length, 4);
  const min = tm.LIVE_MIN_W * tm.LIVE_MIN_H;
  near(area(byKey(cells, 'p1')), min, 1e-6);
  near(area(byKey(cells, 'p2')), min, 1e-6);
  near(area(byKey(cells, 'a')) / area(byKey(cells, 'b')), 3, 1e-6);
  near(cells.reduce((t, c) => t + area(c), 0), 480000, 1e-3);
});

test('liveLayout: the unsized share is capped at 25 percent and the tiles shrink together', () => {
  const kids = Array.from({ length: 2000 }, (_, i) => kid('p' + i, 'pending'));
  kids.push(kid('big', 'done', 1000));
  const cells = tm.liveLayout(kids, 800, 600);
  const pend = cells.filter(c => c.unsized);
  assert.equal(pend.length, 2000);
  near(pend.reduce((t, c) => t + area(c), 0), 120000, 1e-3);
  for (const c of pend) near(area(c), area(pend[0]), 1e-6);
  near(area(byKey(cells, 'big')), 360000, 1e-3);
});

test('liveLayout: nothing sized yet, the pending tiles fill the whole area equally', () => {
  const cells = tm.liveLayout(['a', 'b', 'c', 'd'].map(n => kid(n, 'pending')), 800, 600);
  assert.equal(cells.length, 4);
  for (const c of cells) near(area(c), 120000, 1e-3);
});

test('liveLayout: a scanning tile with 0 bytes is drawn like a pending one, a done tile with 0 bytes is dropped', () => {
  const cells = tm.liveLayout([kid('s', 'scanning', 0), kid('d', 'done', 0), kid('e', 'done', 10)], 800, 600);
  assert.deepEqual(cells.map(c => c.key).sort(), ['e', 's']);
  assert.equal(byKey(cells, 's').unsized, true);
  assert.equal(byKey(cells, 'e').unsized, false);
  // a scanning tile that already has bytes is a sized tile
  const withBytes = tm.liveLayout([kid('s', 'scanning', 5), kid('e', 'done', 10)], 800, 600);
  assert.equal(byKey(withBytes, 's').unsized, false);
  near(area(byKey(withBytes, 's')) / area(byKey(withBytes, 'e')), 0.5, 1e-6);
});

test('liveLayout: the biggest tile is laid out first, whatever the order of the children', () => {
  const cells = tm.liveLayout([kid('p', 'pending'), kid('small', 'done', 1), kid('big', 'done', 100)], 800, 600);
  const big = byKey(cells, 'big');
  assert.equal(big.x, 0);
  assert.equal(big.y, 0);
  assert.ok(area(big) > area(byKey(cells, 'small')) && area(byKey(cells, 'small')) > area(byKey(cells, 'p')), 'sizes ordered');
});

test('liveLayout: a pending entry with bytes set is still unsized', () => {
  const cells = tm.liveLayout([kid('p', 'pending', 999), kid('e', 'done', 10)], 800, 600);
  assert.equal(byKey(cells, 'p').unsized, true);
  near(area(byKey(cells, 'p')), tm.LIVE_MIN_W * tm.LIVE_MIN_H, 1e-3);
  assert.equal(tm.LIVE_MIN_W * tm.LIVE_MIN_H, 2304);
  // a byte value far above the nominal area must not change the tile either
  const huge = tm.liveLayout([kid('p', 'pending', 1000000), kid('e', 'done', 10)], 800, 600);
  assert.equal(byKey(huge, 'p').unsized, true);
  near(area(byKey(huge, 'p')), 2304, 1e-3);
});

test('liveLayout: the "more" entry is one sized tile, dropped when its bytes are 0', () => {
  const more = (bytes) => ({ name: '', state: 'more', bytes, count: 5 });
  const withBytes = tm.liveLayout([more(50), kid('e', 'done', 10)], 800, 600);
  assert.deepEqual(withBytes.map(c => c.key).sort(), ['\u0000more', 'e']);
  assert.equal(byKey(withBytes, '\u0000more').child.count, 5);
  assert.equal(byKey(withBytes, '\u0000more').unsized, false);
  const without = tm.liveLayout([more(0), kid('e', 'done', 10)], 800, 600);
  assert.deepEqual(without.map(c => c.key), ['e']);
});
