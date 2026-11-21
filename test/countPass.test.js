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

const { EventEmitter } = require('node:events');
const { Worker: RealWorker } = require('node:worker_threads');
const { countItemsSync, startCount, activeCount } = require('../src/main/countPass.js');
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

// ---- startCount ----
function makeFake() {
  const made = [];
  class Fake extends EventEmitter {
    constructor(file, opts) {
      super();
      this.file = file; this.opts = opts; this.terminated = 0;
      made.push(this);
    }
    terminate() { this.terminated++; return Promise.resolve(0); }
  }
  return { Fake, made };
}
const collect = () => { const u = []; return { u, cb: (x) => u.push(x) }; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('startCount: maps messages to updates', () => {
  const { Fake, made } = makeFake();
  const { u, cb } = collect();
  startCount('/x', cb, { Worker: Fake });
  made[0].emit('message', { items: 10 });
  made[0].emit('message', { done: true, items: 20 });
  made[0].emit('exit', 0);
  assert.deepEqual(u, [{ state: 'running', items: 10 }, { state: 'done', items: 20 }]);
});

test('startCount: error, non-zero exit and {failed:true} each give exactly one failed update carrying the last items', () => {
  for (const trigger of [
    (w) => w.emit('error', new Error('x')),
    (w) => w.emit('exit', 1),
    (w) => w.emit('message', { failed: true }),
  ]) {
    const { Fake, made } = makeFake();
    const { u, cb } = collect();
    startCount('/x', cb, { Worker: Fake });
    made[0].emit('message', { items: 7 });
    trigger(made[0]);
    made[0].emit('exit', 1);
    made[0].emit('error', new Error('again'));
    assert.deepEqual(u, [{ state: 'running', items: 7 }, { state: 'failed', items: 7 }]);
  }
});

test('startCount: exit before done is failed; exit after done is not', () => {
  const a = makeFake();
  const ua = collect();
  startCount('/x', ua.cb, { Worker: a.Fake });
  a.made[0].emit('exit', 0);
  assert.deepEqual(ua.u, [{ state: 'failed', items: 0 }]);
  const b = makeFake();
  const ub = collect();
  startCount('/x', ub.cb, { Worker: b.Fake });
  b.made[0].emit('message', { done: true, items: 3 });
  b.made[0].emit('exit', 0);
  assert.deepEqual(ub.u, [{ state: 'done', items: 3 }]);
});

test('startCount: stop terminates once, is idempotent, and silences the callback', () => {
  const { Fake, made } = makeFake();
  const { u, cb } = collect();
  const before = activeCount();
  const h = startCount('/x', cb, { Worker: Fake });
  assert.equal(activeCount(), before + 1);
  h.stop();
  h.stop();
  assert.equal(made[0].terminated, 1);
  assert.equal(activeCount(), before);
  made[0].emit('message', { items: 5 });
  made[0].emit('message', { done: true, items: 5 });
  made[0].emit('error', new Error('x'));
  made[0].emit('exit', 1);
  assert.deepEqual(u, []);
});

test('startCount: stop tolerates a terminate that returns no promise or rejects', async () => {
  const { Fake, made } = makeFake();
  Fake.prototype.terminate = function () { this.terminated++; };
  startCount('/x', () => {}, { Worker: Fake }).stop();
  const r = makeFake();
  r.Fake.prototype.terminate = function () { this.terminated++; return Promise.reject(new Error('no')); };
  startCount('/x', () => {}, { Worker: r.Fake }).stop();
  await sleep(10); // an unguarded rejection would crash the test process
  assert.equal(made[0].terminated, 1);
  assert.equal(r.made[0].terminated, 1);
});

test('startCount: activeCount counts live workers and drops one on exit', () => {
  const { Fake, made } = makeFake();
  const base = activeCount();
  const h1 = startCount('/x', () => {}, { Worker: Fake });
  startCount('/x', () => {}, { Worker: Fake });
  assert.equal(activeCount(), base + 2);
  h1.stop();
  assert.equal(activeCount(), base + 1);
  made[1].emit('message', { done: true, items: 1 });
  assert.equal(activeCount(), base + 1);
  made[1].emit('exit', 0);
  assert.equal(activeCount(), base);
});

test('startCount: a throwing Worker constructor yields failed and a safe stop', () => {
  const { u, cb } = collect();
  const base = activeCount();
  const h = startCount('/x', cb, { Worker: class { constructor() { throw new Error('x'); } } });
  assert.deepEqual(u, [{ state: 'failed', items: 0 }]);
  assert.doesNotThrow(() => h.stop());
  assert.equal(activeCount(), base);
});

test('startCount: passes the countWorker.js path next to countPass.js and workerData', () => {
  const { Fake, made } = makeFake();
  startCount('/some/root', () => {}, { Worker: Fake });
  assert.equal(made[0].file, path.join(path.dirname(require.resolve('../src/main/countPass.js')), 'countWorker.js'));
  assert.deepEqual(made[0].opts.workerData, { countRoot: '/some/root' });
});

test('startCount: stop() ends a real worker thread that never finishes', async () => {
  const t = mkTmp('count');
  const spin = path.join(t, 'spin.js');
  fs.writeFileSync(spin, 'while (true) {}\n');
  let worker = null;
  let exited;
  const exitP = new Promise((r) => { exited = r; });
  class Spy extends RealWorker {
    constructor(...a) { super(...a); worker = this; this.on('exit', () => exited(true)); }
  }
  const h = startCount(t, () => {}, { workerFile: spin, Worker: Spy });
  try {
    h.stop();
    const ok = await Promise.race([exitP, sleep(5000).then(() => false)]);
    assert.equal(ok, true);
  } finally {
    if (worker) await worker.terminate();
  }
});

test('startCount: real worker counts a real tree and equals countItemsSync', async () => {
  const r = mkTmp('count');
  for (let i = 0; i < 5; i++) {
    fs.mkdirSync(path.join(r, 'd' + i));
    for (let j = 0; j < 9; j++) fs.writeFileSync(path.join(r, 'd' + i, 'f' + j), 'x');
  }
  const base = activeCount();
  const { u, cb } = collect();
  startCount(r, cb, {});
  for (let i = 0; i < 200 && !u.some((x) => x.state === 'done'); i++) await sleep(25);
  const done = u.find((x) => x.state === 'done');
  assert.ok(done, 'worker finished');
  assert.equal(done.items, countItemsSync(r));
  for (let i = 0; i < 80 && activeCount() !== base; i++) await sleep(25);
  assert.equal(activeCount(), base);
});

test('startCount: a worker file that does not exist yields failed (broken package)', async () => {
  const t = mkTmp('count');
  const { u, cb } = collect();
  startCount(t, cb, { workerFile: path.join(t, 'nope.js') });
  for (let i = 0; i < 200 && !u.length; i++) await sleep(25);
  assert.equal(u.length, 1);
  assert.equal(u[0].state, 'failed');
});
