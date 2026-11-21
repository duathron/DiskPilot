'use strict';
// P2: scan counters, count lifecycle, fs:scanSnapshot and the last-scan store (main side).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { makeHarness } = require('./mainHarness');

const h = makeHarness();
const { scanNode } = h.scanner;
const { createCtrl } = require('../src/main/scanCtrl');
const { rebuildTree, countNodes: countFlat } = require('../src/main/treeTransfer');
const { buildFixtureTree, cleanupFixtureTree } = require('./fixtures/buildTree');
const { countItemsSync } = require('../src/main/countPass.js');
const A = h.makeSender(1);
const call = h.call;

const fixtureRoots = [];
test.after(() => { for (const r of fixtureRoots) cleanupFixtureTree(r); });
function fixture() {
  const root = h.mkTmp('fx');
  buildFixtureTree(root);
  fixtureRoots.push(root);
  return root;
}

function countNodes(n) {
  return 1 + (Array.isArray(n.children) ? n.children.reduce((s, c) => s + countNodes(c), 0) : 0);
}
function anyNode(n, pred) {
  return pred(n) || (Array.isArray(n.children) && n.children.some((c) => anyNode(c, pred)));
}
function allPaths(n, out = []) {
  out.push(n.path);
  if (Array.isArray(n.children)) n.children.forEach((c) => allPaths(c, out));
  return out;
}
async function pullAll(hh, sender, res) {
  const chunks = [];
  for (let i = 0; i < res.chunkCount; i++) {
    const part = await hh.call('fs:scanChunk', sender, res.scanId, i);
    assert.equal(part.ok, true);
    chunks.push(part);
  }
  return chunks;
}
const isRoot = process.getuid && process.getuid() === 0;

// ---- Task 5: counters ----

test('counters: items equals the node count and bytes equals the root size', async () => {
  const dir = fixture();
  const ctrl = createCtrl();
  const root = await scanNode(dir, h.makeSender(1), 'x', ctrl, new Set());
  assert.equal(ctrl.items, countNodes(root));
  assert.equal(ctrl.bytes, root.size);
  assert.ok(root.size > 0);
  assert.equal(ctrl.items, ctrl.yieldCounter);
  assert.ok(anyNode(root, (n) => n.isSymlink === true), 'fixture has a symlink');
  assert.ok(anyNode(root, (n) => n.isDuplicate === true), 'fixture has a hardlink duplicate');
  if (!isRoot) assert.ok(anyNode(root, (n) => n.error === true), 'fixture has an error entry');
});

test('counters: an error entry is one visit and adds no bytes', async () => {
  const dir = h.mkTmp('missing');
  const ctrl = createCtrl();
  const root = await scanNode(path.join(dir, 'missing'), h.makeSender(1), 'x', ctrl, new Set());
  assert.equal(ctrl.items, 1);
  assert.equal(ctrl.bytes, 0);
  assert.equal(root.error, true);
});

test('counters: currentPath is a visited path and changes during a run', async () => {
  const dir = fixture();
  const ctrl0 = createCtrl();
  const tree = await scanNode(dir, h.makeSender(1), 'x', ctrl0, new Set());
  assert.ok(ctrl0.currentPath.length > 0);
  assert.ok(allPaths(tree).includes(ctrl0.currentPath));
  const seen = [];
  for (const n of [3, 6, 9]) {
    const ctrl = createCtrl();
    h.cutAtVisit(ctrl, n, () => seen.push(ctrl.currentPath));
    await scanNode(dir, h.makeSender(1), 'x', ctrl, new Set());
  }
  assert.equal(seen.length, 3);
  for (const p of seen) assert.ok(p === dir || p.startsWith(dir + path.sep), p);
  assert.ok(new Set(seen).size >= 2);
});

test('counters: a user-cancelled partial tree still has items == node count and bytes == root size', async () => {
  const dir = fixture();
  const ctrl = createCtrl();
  const { cancelScanCtrl } = h.scanner;
  h.cutAtVisit(ctrl, 7, () => cancelScanCtrl(ctrl, 'user'));
  const root = await scanNode(dir, h.makeSender(1), 'x', ctrl, new Set());
  assert.equal(root.incomplete, true);
  assert.equal(ctrl.items, countNodes(root));
  assert.equal(ctrl.bytes, root.size);
  assert.equal(ctrl.items, ctrl.yieldCounter);
});

test('parity: countItemsSync equals the scan node count on the fixture and on cycle/symlink trees', async () => {
  const dir = fixture();
  const res = await call('fs:scan', A, dir, 'par-1');
  assert.equal(res.ok, true);
  assert.equal(countItemsSync(dir), res.nodeCount);
  assert.equal(res.nodeCount, countNodes(rebuildTree(await pullAll(h, A, res))));
  await call('fs:releaseScan', A, 'par-1');

  const r = h.mkTmp('cycle');
  fs.mkdirSync(path.join(r, 'a'));
  fs.writeFileSync(path.join(r, 'a', 'f'), 'x');
  fs.symlinkSync(r, path.join(r, 'a', 'loop'));
  fs.symlinkSync(path.join(r, 'a'), path.join(r, 'link'));
  const res2 = await call('fs:scan', A, r, 'par-2');
  assert.equal(res2.ok, true);
  assert.equal(countItemsSync(r), res2.nodeCount);
  assert.equal(res2.nodeCount, countFlat(rebuildTree(await pullAll(h, A, res2))));
  await call('fs:releaseScan', A, 'par-2');
});

// ---- Task 6: count lifecycle ----
const countPass = require('../src/main/countPass.js');
const realStartCount = countPass.startCount;
let starts = [];
let stops = 0;
function installCountSpy(onStart) {
  starts = [];
  stops = 0;
  countPass.startCount = (root, cb) => {
    starts.push({ root, cb });
    if (onStart) onStart(cb);
    return { stop() { stops++; } };
  };
}
test.afterEach(() => { countPass.startCount = realStartCount; });

function bigTree(name = 'big') {
  const dir = h.mkTmp(name);
  for (let d = 0; d < 9; d++) {
    fs.mkdirSync(path.join(dir, 'd' + d));
    for (let f = 0; f < 50; f++) fs.writeFileSync(path.join(dir, 'd' + d, 'f' + f), 'x');
  }
  return dir;
}
let nextId = 100;
const freshSender = () => h.makeSender(nextId++);
const tick = () => new Promise((r) => setImmediate(r));

test('count lifecycle: started for the scan root before the first await', async () => {
  installCountSpy();
  const dir = bigTree();
  const p = call('fs:scan', A, dir, 'cl-1');
  assert.equal(starts.length, 1);
  assert.equal(starts[0].root, dir);
  await p;
  await call('fs:releaseScan', A, 'cl-1');
});

test('count lifecycle: stopped exactly once after a normal end', async () => {
  installCountSpy();
  const S = freshSender();
  const res = await call('fs:scan', S, bigTree(), 'cl-2');
  assert.equal(res.ok, true);
  assert.equal(starts.length, 1);
  assert.equal(stops, 1);
});

test('count lifecycle: stopped on user cancel, synchronously', async () => {
  installCountSpy();
  const S = freshSender();
  const p = call('fs:scan', S, bigTree(), 'cl-3');
  await call('fs:cancelScan', S, 'cl-3');
  assert.equal(starts.length, 1);
  assert.equal(stops, 1);
  const res = await p;
  assert.equal(res.partial, true);
  assert.equal(stops, 1);
});

test('count lifecycle: stopped when the scan is superseded', async () => {
  installCountSpy();
  const S = freshSender();
  const dir = bigTree();
  const p1 = call('fs:scan', S, dir, 'cl-4a');
  const p2 = call('fs:scan', S, dir, 'cl-4b');
  assert.equal(starts.length, 2);
  assert.equal(stops, 1);
  await Promise.all([p1, p2]);
  assert.equal(stops, 2);
});

test('count lifecycle: stopped when the window is destroyed', async () => {
  installCountSpy();
  const S = freshSender();
  const p = call('fs:scan', S, bigTree(), 'cl-5');
  S.emit('destroyed');
  assert.equal(stops, 1);
  assert.deepEqual(await p, { ok: false, cancelled: true });
  assert.equal(stops, 1);
});

test('count lifecycle: stopped on render-process-gone', async () => {
  installCountSpy();
  const S = freshSender();
  const p = call('fs:scan', S, bigTree(), 'cl-6');
  S.emit('render-process-gone');
  assert.equal(stops, 1);
  assert.deepEqual(await p, { ok: false, cancelled: true });
  assert.equal(stops, 1);
});

test('count lifecycle: stopped when the scan throws', async () => {
  installCountSpy();
  const S = freshSender();
  S.isDestroyed = () => { throw new Error('boom'); };
  const res = await call('fs:scan', S, bigTree(), 'cl-7');
  assert.equal(res.ok, false);
  assert.equal(res.error, 'boom');
  assert.equal(stops, 1);
});

test('count lifecycle: a second window\'s scan does not stop the first window\'s count', async () => {
  installCountSpy();
  const S1 = freshSender();
  const S2 = freshSender();
  const dir = bigTree();
  const p1 = call('fs:scan', S1, dir, 'cl-8a');
  const p2 = call('fs:scan', S2, dir, 'cl-8b');
  assert.equal(starts.length, 2);
  assert.equal(stops, 0);
  await Promise.all([p1, p2]);
  assert.equal(stops, 2);
});

test('count lifecycle: the update callback is stored in scan.count', async () => {
  installCountSpy();
  const S = freshSender();
  const p = call('fs:scan', S, bigTree(), 'cl-9');
  const scan = () => h.existingState(S).scan;
  assert.deepEqual(scan().count, { state: 'running', items: 0 });
  starts[0].cb({ state: 'running', items: 42 });
  assert.deepEqual(scan().count, { state: 'running', items: 42 });
  starts[0].cb({ state: 'done', items: 99 });
  assert.deepEqual(scan().count, { state: 'done', items: 99 });
  starts[0].cb({ state: 'failed', items: 7 });
  assert.deepEqual(scan().count, { state: 'failed', items: 7 });
  await p;
});

test('count lifecycle: a synchronous failed update at start is kept', async () => {
  installCountSpy((cb) => cb({ state: 'failed', items: 0 }));
  const S = freshSender();
  const p = call('fs:scan', S, bigTree(), 'cl-10');
  assert.equal(h.existingState(S).scan.count.state, 'failed');
  await p;
});

test('count lifecycle: a worker crash mid-scan does not change the scan result', async () => {
  installCountSpy();
  const S = freshSender();
  const dir = bigTree();
  const p = call('fs:scan', S, dir, 'cl-11');
  await tick();
  starts[0].cb({ state: 'failed', items: 3 });
  const res = await p;
  assert.equal(res.ok, true);
  assert.equal(res.nodeCount, countItemsSync(dir));
});

test('count lifecycle: real worker threads are gone after every exit path', async () => {
  const dir = bigTree();
  const settle = async () => {
    for (let i = 0; i < 80 && countPass.activeCount() !== 0; i++) await new Promise((r) => setTimeout(r, 25));
    return countPass.activeCount();
  };
  assert.equal(await settle(), 0);
  // normal end
  const S0 = freshSender();
  await call('fs:scan', S0, dir, 'rw-0');
  assert.equal(await settle(), 0);
  // user cancel (synchronous)
  const S1 = freshSender();
  const p1 = call('fs:scan', S1, dir, 'rw-1');
  assert.equal(countPass.activeCount(), 1);
  await call('fs:cancelScan', S1, 'rw-1');
  assert.equal(countPass.activeCount(), 0);
  await p1;
  // supersede: only the new scan's worker is live
  const S2 = freshSender();
  const p2a = call('fs:scan', S2, dir, 'rw-2a');
  const p2b = call('fs:scan', S2, dir, 'rw-2b');
  assert.equal(countPass.activeCount(), 1);
  await Promise.all([p2a, p2b]);
  assert.equal(await settle(), 0);
  // window destroyed
  const S3 = freshSender();
  const p3 = call('fs:scan', S3, dir, 'rw-3');
  assert.equal(countPass.activeCount(), 1);
  S3.emit('destroyed');
  assert.equal(countPass.activeCount(), 0);
  await p3;
});
