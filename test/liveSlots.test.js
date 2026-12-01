'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { createLiveState, onDirRead } = require('../src/main/liveSlots');

const D = (name, dir) => ({ name, isDirectory: () => dir });

test('onDirRead: a scan root with several entries is the live root, one pending slot per entry in readdir order', () => {
  const live = createLiveState();
  onDirRead(live, '/r', [D('a', true), D('b', false), D('c', true)]);
  assert.equal(live.liveRoot, '/r');
  assert.deepEqual(live.slots.map(s => [s.name, s.bytes, s.state]), [['a', 0, 'pending'], ['b', 0, 'pending'], ['c', 0, 'pending']]);
  for (const s of live.slots) assert.equal('path' in s, false);
});

test('onDirRead: exactly one directory child becomes the live root and gets its slots after its own readdir', () => {
  const live = createLiveState();
  onDirRead(live, '/r', [D('only', true)]);
  assert.equal(live.liveRoot, path.join('/r', 'only'));
  assert.equal(live.slots, null);
  onDirRead(live, path.join('/r', 'only'), [D('x', false), D('y', true)]);
  assert.deepEqual(live.slots.map(s => s.name), ['x', 'y']);
});

test('onDirRead: a single child that is a file or a symlink keeps the scan root', () => {
  const live = createLiveState();
  onDirRead(live, '/r', [D('f', false)]);
  assert.equal(live.liveRoot, '/r');
  assert.equal(live.slots.length, 1);
});

test("onDirRead: one level only, the live root's own single directory child does not move it again", () => {
  const live = createLiveState();
  onDirRead(live, '/r', [D('only', true)]);
  onDirRead(live, path.join('/r', 'only'), [D('deep', true)]);
  assert.equal(live.liveRoot, path.join('/r', 'only'));
  assert.equal(live.slots.length, 1);
  assert.equal(live.slots[0].name, 'deep');
});

test('onDirRead: a readdir of any other directory never creates or replaces slots', () => {
  const a = createLiveState();
  onDirRead(a, '/r', [D('only', true)]);
  onDirRead(a, '/r/other', [D('z', false)]);
  assert.equal(a.slots, null);
  assert.equal(a.liveRoot, path.join('/r', 'only'));

  const b = createLiveState();
  onDirRead(b, '/r', [D('a', true), D('b', false)]);
  const before = b.slots;
  onDirRead(b, '/r/a', [D('q', false)]);
  assert.equal(b.slots, before);
  assert.equal(b.slots.length, 2);
  // a second readdir of the live root itself must not replace existing slots either
  b.slots[0].bytes = 7;
  onDirRead(b, '/r', [D('other', false)]);
  assert.equal(b.slots, before);
  assert.deepEqual(b.slots.map(s => [s.name, s.bytes]), [['a', 7], ['b', 0]]);
});

test('onDirRead: an empty scan root gives zero slots, not null', () => {
  const live = createLiveState();
  onDirRead(live, '/r', []);
  assert.equal(live.liveRoot, '/r');
  assert.deepEqual(live.slots, []);
});
