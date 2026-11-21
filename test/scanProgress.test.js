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
