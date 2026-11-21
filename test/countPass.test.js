'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const PREFIX = 'diskpilot-test-';
const tmpDirs = [];
const mkTmp = (name) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `${PREFIX}${name}-`));
  tmpDirs.push(dir);
  return dir;
};
function chmodTree(dir) {
  try { fs.chmodSync(dir, 0o755); } catch (_) { return; }
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return; }
  for (const e of entries) if (e.isDirectory()) chmodTree(path.join(dir, e.name));
}
test.after(() => {
  for (const d of tmpDirs) {
    try { chmodTree(d); fs.rmSync(d, { recursive: true, force: true }); } catch (_) {}
  }
});

const { countItemsSync } = require('../src/main/countPass.js');
const { countItems } = require('../src/main/countWorker.js');

function basicTree() {
  const r = mkTmp('count');
  fs.writeFileSync(path.join(r, 'f1'), 'x');
  fs.mkdirSync(path.join(r, 'a', 'b'), { recursive: true });
  fs.writeFileSync(path.join(r, 'a', 'f2'), 'x');
  fs.writeFileSync(path.join(r, 'a', 'b', 'f3'), 'x');
  fs.mkdirSync(path.join(r, 'empty'));
  return r;
}

test('count: root counts 1, every dirent counts 1', () => {
  assert.equal(countItemsSync(basicTree()), 7);
});

test('count: a file as root is 1, a missing root is 1', () => {
  const t = mkTmp('count');
  const f = path.join(t, 'file');
  fs.writeFileSync(f, 'x');
  assert.equal(countItemsSync(f), 1);
  assert.equal(countItemsSync(path.join(t, 'nope')), 1);
});

test('count: a symlink to a directory is counted but not descended', () => {
  const r = mkTmp('count');
  fs.mkdirSync(path.join(r, 'real'));
  fs.writeFileSync(path.join(r, 'real', 'x'), '1');
  fs.writeFileSync(path.join(r, 'real', 'y'), '1');
  fs.symlinkSync(path.join(r, 'real'), path.join(r, 'link'));
  assert.equal(countItemsSync(r), 5);
});

test('count: a symlink cycle terminates', () => {
  const r = mkTmp('count');
  fs.mkdirSync(path.join(r, 'a'));
  fs.symlinkSync(r, path.join(r, 'a', 'loop'));
  assert.equal(countItemsSync(r), 3);
});

test('count: an unreadable directory counts 1 and is not descended', { skip: process.getuid && process.getuid() === 0 }, () => {
  const r = mkTmp('count');
  fs.mkdirSync(path.join(r, 'locked'));
  fs.writeFileSync(path.join(r, 'locked', 'x'), '1');
  fs.chmodSync(path.join(r, 'locked'), 0o000);
  assert.equal(countItemsSync(r), 2);
});

test('count: a dirent of unknown type gets one lstatSync and is descended if a directory', () => {
  const unknown = (name) => ({
    name, isFile: () => false, isDirectory: () => false, isSymbolicLink: () => false,
    isBlockDevice: () => false, isCharacterDevice: () => false, isFIFO: () => false, isSocket: () => false,
  });
  const file = (name) => ({ ...unknown(name), isFile: () => true });
  const lstats = [];
  const fakeFs = {
    lstatSync(p) { lstats.push(p); return { isDirectory: () => p === '/r' || p === '/r/u' }; },
    readdirSync(p) {
      if (p === '/r') return [unknown('u'), file('f')];
      if (p === '/r/u') return [file('c1'), file('c2')];
      throw new Error('unexpected ' + p);
    },
  };
  assert.equal(countItems('/r', { fs: fakeFs }), 5);
  assert.deepEqual(lstats, ['/r', '/r/u']);
});

test('count: onProgress fires per directory when time passes, never when it does not', () => {
  const r = basicTree();
  let calls = 0;
  assert.equal(countItems(r, { now: () => 5, onProgress: () => { calls++; } }), 7);
  assert.equal(calls, 0);
  let t = 0;
  const seen = [];
  const total = countItems(r, { now: () => (t += 1000), onProgress: (n) => seen.push(n) });
  assert.equal(total, 7);
  assert.equal(seen.length, 4);
  for (let i = 1; i < seen.length; i++) assert.ok(seen[i] >= seen[i - 1]);
  assert.equal(seen[seen.length - 1], total);
});

test('count: importing the worker module on the main thread starts nothing', () => {
  const mod = require('../src/main/countWorker.js');
  assert.equal(typeof mod.countItems, 'function');
});
