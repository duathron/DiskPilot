'use strict';
// Renderer pieces of the partial (user-cancelled) scan result: copy, banner, delete count.
const test   = require('node:test');
const assert = require('node:assert/strict');
const path   = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT  = path.join(__dirname, '..');
const JS    = pathToFileURL(path.join(ROOT, 'src/renderer/js') + '/').href;
const STUBS = pathToFileURL(path.join(__dirname, 'stubs') + '/').href;

require('./registerEsmHooks.js');

let scan, partial, S, el, statusLog;
globalThis.window = { dt: { trackEvent() {} } };
globalThis.document = { getElementById: () => null };

test.before(async () => {
  scan = await import(JS + 'scan.js');
  partial = await import(JS + 'partial.js');
  S = (await import(STUBS + 'state.js')).S;
  el = (await import(STUBS + 'elements.js')).el;
  statusLog = (await import(STUBS + 'statusBar.js')).statusLog;
  el.partialBanner = { hidden: null, textContent: '', classList: { toggle(c, on) { if (c === 'hidden') el.partialBanner.hidden = on; } } };
});

test('partial.js: the copy constants are exactly the designed texts', () => {
  assert.equal(partial.PARTIAL_BANNER_TEXT, 'Partial result — scan was stopped. Sizes of marked folders are lower bounds.');
  assert.equal(partial.PARTIAL_STATUS_TEXT, 'Partial scan — sizes are lower bounds');
  assert.equal(partial.PARTIAL_DUP_TEXT, 'Partial scan — may miss duplicates');
  assert.equal(partial.INCOMPLETE_TITLE, 'Not fully scanned — size is a lower bound');
});

test('partial.js: isIncomplete is true only for incomplete === true', () => {
  assert.equal(partial.isIncomplete({ incomplete: true }), true);
  for (const n of [{}, { incomplete: false }, { incomplete: 'yes' }, null, undefined]) {
    assert.equal(partial.isIncomplete(n), false);
  }
});

test('partial.js: markLabel appends " …" only for incomplete nodes', () => {
  assert.equal(partial.markLabel('a', { incomplete: true }), 'a …');
  assert.equal(partial.markLabel('a', {}), 'a');
  assert.equal(partial.markLabel('a', null), 'a');
});

test('partial.js: scanDoneStatus', () => {
  assert.equal(partial.scanDoneStatus(true), 'Partial scan — sizes are lower bounds');
  assert.equal(partial.scanDoneStatus(false), 'Scan complete');
});

test('partial.js: countIncomplete counts only found incomplete nodes', () => {
  const nodes = { '/a': { incomplete: true }, '/b': {}, '/c': { incomplete: false } };
  assert.equal(partial.countIncomplete(['/a', '/b', '/c', '/missing'], p => nodes[p] || null), 1);
  assert.equal(partial.countIncomplete(['/a', '/a'], p => nodes[p] || null), 2);
  assert.equal(partial.countIncomplete([], () => null), 0);
});

test('showState: the banner shows for a partial tree in tree, chart and panel views only', () => {
  const table = [
    [true, {}, 'tree', false], [true, {}, 'chart', false], [true, {}, 'panel', false],
    [true, {}, 'scanning', true], [true, {}, 'empty', true], [true, {}, 'onboarding', true],
    [false, {}, 'tree', true], [true, null, 'tree', true],
  ];
  for (const [p, tree, state, hidden] of table) {
    S.partial = p; S.tree = tree;
    el.partialBanner.hidden = null; el.partialBanner.textContent = '';
    scan.showState(state);
    assert.equal(el.partialBanner.hidden, hidden, `${p} ${!!tree} ${state}`);
    if (!hidden) assert.equal(el.partialBanner.textContent, partial.PARTIAL_BANNER_TEXT);
  }
  S.partial = false; S.tree = null;
});
