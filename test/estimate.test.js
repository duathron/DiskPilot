'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');

const { resolveEstimate } = require('../src/main/estimate.js');

const store = (entries) => ({ get: (p) => (entries && entries[p]) || null });
const STAT = { blocks: 100, bfree: 40, bsize: 4096 };

test('estimate: a store hit wins even for a volume root', async () => {
  let statfsCalls = 0;
  const deps = { statfs: async () => { statfsCalls++; return STAT; }, lstat: async () => ({ dev: 1 }) };
  const r = await resolveEstimate('/', store({ '/': { size: 500, items: 42, date: 7 } }), deps);
  assert.deepEqual(r, { kind: 'last', items: 42, bytes: 500, date: 7 });
  assert.equal(statfsCalls, 0);
});

test('estimate: a store entry without positive items falls through to volume/null', async () => {
  const deps = { statfs: async () => STAT, lstat: async () => ({ dev: 1 }) };
  for (const items of [0, undefined, -1, 1.5, NaN]) {
    const s = store({ '/': { size: 1, items, date: 1 } });
    assert.deepEqual(await resolveEstimate('/', s, deps), { kind: 'volume', bytes: 60 * 4096 }, String(items));
    assert.equal(await resolveEstimate('/some/dir', s, deps), null);
  }
});

test('estimate: path.parse root equals the path gives volume used bytes', async () => {
  const deps = { statfs: async () => STAT, lstat: async () => ({ dev: 1 }) };
  assert.deepEqual(await resolveEstimate('/', store(), deps), { kind: 'volume', bytes: 60 * 4096 });
});

test('estimate: a dev change from the parent is a volume root, the same dev is not', async () => {
  let statfsCalls = 0;
  const statfs = async () => { statfsCalls++; return STAT; };
  const changed = { statfs, lstat: async (p) => ({ dev: p === '/Volumes/X' ? 2 : 1 }) };
  assert.deepEqual(await resolveEstimate('/Volumes/X', store(), changed), { kind: 'volume', bytes: 60 * 4096 });
  assert.equal(statfsCalls, 1);
  const same = { statfs, lstat: async () => ({ dev: 1 }) };
  assert.equal(await resolveEstimate('/Volumes/X', store(), same), null);
  assert.equal(statfsCalls, 1);
});

test('estimate: an ordinary folder with no store entry is null', async () => {
  const deps = { statfs: async () => STAT, lstat: async () => ({ dev: 1 }) };
  assert.equal(await resolveEstimate('/home/u/docs', store(), deps), null);
});

test('estimate: statfs errors give null', async () => {
  const lstat = async () => ({ dev: 1 });
  const variants = [
    async () => { throw new Error('x'); },
    () => { throw new Error('sync'); },
    async () => ({ blocks: NaN, bfree: 1, bsize: 4096 }),
    async () => ({ blocks: 10, bfree: 10, bsize: 4096 }),
    async () => ({ blocks: 10, bfree: 11, bsize: 4096 }),
  ];
  for (const statfs of variants) assert.equal(await resolveEstimate('/', store(), { statfs, lstat }), null);
});

test('estimate: lstat errors give null', async () => {
  const deps = { statfs: async () => STAT, lstat: async () => { throw new Error('x'); } };
  assert.equal(await resolveEstimate('/Volumes/X', store(), deps), null);
  const half = { statfs: async () => STAT, lstat: async (p) => { if (p === '/') throw new Error('x'); return { dev: 2 }; } };
  assert.equal(await resolveEstimate('/Volumes/X', store(), half), null);
});

test('estimate: a trailing slash is normalized', async () => {
  const deps = { statfs: async () => STAT, lstat: async (p) => ({ dev: p === '/Volumes/X' ? 2 : 1 }) };
  assert.deepEqual(await resolveEstimate('/Volumes/X/', store(), deps), { kind: 'volume', bytes: 60 * 4096 });
});

test('estimate: real fs smoke', { skip: process.platform === 'win32' }, async () => {
  const r = await resolveEstimate('/', store());
  assert.equal(r.kind, 'volume');
  assert.ok(r.bytes > 0);
});

test('estimate: statfs and lstat are asked about the resolved path and its parent', async () => {
  const statfsArgs = [];
  const lstatArgs = [];
  const deps = {
    statfs: async (p) => { statfsArgs.push(p); return STAT; },
    lstat: async (p) => { lstatArgs.push(p); return { dev: p === '/Volumes/X' ? 2 : 1 }; },
  };
  const asked = [];
  const spyStore = { get: (p) => { asked.push(p); return null; } };
  assert.deepEqual(await resolveEstimate('/Volumes/X/', spyStore, deps), { kind: 'volume', bytes: 60 * 4096 });
  assert.deepEqual(asked, ['/Volumes/X/']);
  assert.deepEqual(statfsArgs, ['/Volumes/X']);
  assert.deepEqual(lstatArgs, ['/Volumes/X', '/Volumes']);
  assert.deepEqual(await resolveEstimate('/', spyStore, deps), { kind: 'volume', bytes: 60 * 4096 });
  assert.deepEqual(statfsArgs, ['/Volumes/X', '/']);
});
