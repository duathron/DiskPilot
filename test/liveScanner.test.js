'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { makeHarness } = require('./mainHarness');
const { buildFixtureTree, cleanupFixtureTree } = require('./fixtures/buildTree');

const h = makeHarness();
const { scanNode, cancelScanCtrl } = h.scanner;
const { createCtrl } = require('../src/main/scanCtrl');
const { createLiveState } = require('../src/main/liveSlots');
const { flattenTree } = require('../src/main/treeTransfer');

const sender = h.makeSender();
const scan = (dir, ctrl) => scanNode(dir, sender, 'id', ctrl, new Set());
const preorder = (n) => [[n.path, n.size, n.allocated, n.files, n.folders, !!n.isDuplicate], ...(n.children || []).flatMap(preorder)];
const anyIncomplete = (n) => !!n.incomplete || (Array.isArray(n.children) && n.children.some(anyIncomplete));

let fixture = null;
function mainFixture() {
  if (!fixture) {
    const dir = h.mkTmp('live');
    fixture = { dir, ...buildFixtureTree(dir) };
  }
  return fixture;
}
test.after(() => { if (fixture) cleanupFixtureTree(fixture.dir); });

test('createCtrl: carries a live state of its own per call', () => {
  const a = createCtrl();
  const b = createCtrl();
  assert.deepEqual(a.live, createLiveState());
  assert.notEqual(a.live, b.live);
});

test('slot index is handed down: every top-level slot ends with the bytes of its own subtree', async () => {
  const { dir, paths } = mainFixture();
  const ctrl = createCtrl();
  const tree = await scan(dir, ctrl);
  assert.ok(flattenTree(tree).nodes.some(n => n.isDuplicate), 'the hardlink pair produced a duplicate');
  assert.ok(paths.hardlinkA.startsWith(paths.alpha) && paths.hardlinkB.startsWith(paths.omega));
  const nonZero = ctrl.live.slots.map(s => s.bytes).filter(b => b > 0);
  assert.equal(new Set(nonZero).size, nonZero.length, `non-zero slot sizes are pairwise distinct: ${nonZero}`);
  assert.ok(nonZero.length >= 2);
  assert.equal(ctrl.live.slots.length, tree.children.length);
  let total = 0;
  for (const s of ctrl.live.slots) {
    const child = tree.children.find(c => c.name === s.name);
    assert.ok(child, `slot ${s.name} has an entry`);
    assert.equal(s.bytes, child.size, `bytes of slot ${s.name}`);
    total += s.bytes;
  }
  assert.equal(total, tree.size);
});

test('user cancel mid-scan: slots equal the partial tree', async () => {
  const { dir } = mainFixture();
  const ctrl = createCtrl();
  h.cutAtVisit(ctrl, 8, () => cancelScanCtrl(ctrl, 'user'));
  const tree = await scan(dir, ctrl);
  assert.ok(anyIncomplete(tree), 'the scan was cut');
  assert.ok(tree.children.some(c => c.incomplete), 'a top-level entry is incomplete');
  let total = 0;
  for (const s of ctrl.live.slots) {
    const child = tree.children.find(c => c.name === s.name);
    if (child) {
      assert.equal(s.bytes, child.size, `bytes of slot ${s.name}`);
      assert.equal(s.state, child.incomplete ? 'scanning' : 'done', `state of slot ${s.name}`);
    } else {
      assert.equal(s.bytes, 0, `bytes of absent slot ${s.name}`);
      assert.equal(s.state, 'pending', `state of absent slot ${s.name}`);
    }
    total += s.bytes;
  }
  assert.equal(total, tree.size);
  assert.ok(ctrl.live.slots.some(s => s.state === 'scanning'));
});

test('after the scan every slot is done', async () => {
  const { dir } = mainFixture();
  const ctrl = createCtrl();
  await scan(dir, ctrl);
  assert.ok(ctrl.live.slots.length > 0);
  assert.ok(ctrl.live.slots.every(s => s.state === 'done'));
});

test('slot states run pending, scanning, done in scan order', async () => {
  const dir = h.mkTmp('states');
  for (const d of ['a', 'big', 'z']) fs.mkdirSync(path.join(dir, d));
  fs.writeFileSync(path.join(dir, 'a', 'f'), 'x');
  fs.writeFileSync(path.join(dir, 'z', 'f'), 'x');
  for (let i = 0; i < 450; i++) fs.writeFileSync(path.join(dir, 'big', `f${i}`), 'x');
  const ctrl = createCtrl();
  let settled = false;
  const p = scan(dir, ctrl).finally(() => { settled = true; });
  const seen = [];
  const sample = () => { if (ctrl.live.slots) seen.push({ v: ctrl.live.slots.map(s => s.state[0]).join(''), names: ctrl.live.slots.map(s => s.name) }); };
  const deadline = Date.now() + 10000;
  while (!settled && Date.now() < deadline) {
    sample();
    await new Promise(r => setImmediate(r));
  }
  assert.ok(settled, 'scan ended within 10 s');
  await p;
  sample();
  const names = ctrl.live.slots.map(s => s.name);
  const bi = names.indexOf('big');
  assert.ok(seen.some(({ v }) => v[bi] === 's' && v.slice(0, bi) === 'd'.repeat(bi) && v.slice(bi + 1) === 'p'.repeat(v.length - bi - 1)),
    `no sampled vector fits: ${[...new Set(seen.map(s => s.v))].join(' ')}`);
  assert.equal(seen.at(-1).v, 'd'.repeat(names.length));
});

test('live bookkeeping does not change the scan result', async () => {
  const { dir } = mainFixture();
  const withLive = createCtrl();
  const without = createCtrl();
  delete without.live;
  assert.equal(without.live, undefined);
  const a = await scan(dir, withLive);
  const b = await scan(dir, without);
  assert.ok(withLive.live.slots.length > 0);
  assert.deepEqual(preorder(a), preorder(b));
});

test('single-child scan root: the live root is the child, slots are its entries', async () => {
  const outer = h.mkTmp('single');
  fs.mkdirSync(path.join(outer, 'inner', 'y'), { recursive: true });
  fs.writeFileSync(path.join(outer, 'inner', 'x'), 'x'.repeat(1000));
  fs.writeFileSync(path.join(outer, 'inner', 'y', 'z'), 'z'.repeat(500));
  const ctrl = createCtrl();
  const tree = await scan(outer, ctrl);
  assert.equal(ctrl.live.liveRoot, path.join(outer, 'inner'));
  assert.deepEqual(ctrl.live.slots.map(s => s.name).sort(), ['x', 'y']);
  const y = tree.children[0].children.find(c => c.name === 'y');
  const slotY = ctrl.live.slots.find(s => s.name === 'y');
  assert.ok(y.size > 0);
  assert.equal(slotY.bytes, y.size);
});

test("slots exist only for the live root's entries", async () => {
  const { dir } = mainFixture();
  const ctrl = createCtrl();
  const tree = await scan(dir, ctrl);
  const nodes = flattenTree(tree).nodes.length;
  assert.ok(nodes > tree.children.length);
  assert.equal(ctrl.live.slots.length, fs.readdirSync(dir).length);
});

test('scanNode without ctrl.live behaves as before', async () => {
  const { dir } = mainFixture();
  const ctrl = createCtrl();
  delete ctrl.live;
  await assert.doesNotReject(scan(dir, ctrl));
});
