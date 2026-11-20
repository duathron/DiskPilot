'use strict';
const test = require('node:test'); const assert = require('node:assert/strict');
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const { buildFixtureTree, cleanupFixtureTree } = require('./fixtures/buildTree');
const SKIP_REASON = process.platform === 'win32' ? 'win32: no chmod-000 / POSIX symlink semantics'
  : (typeof process.getuid === 'function' && process.getuid() === 0) ? 'root: chmod 000 does not block readdir' : false;
const roots = [];
const mkRoot = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'diskpilot-test-pin-')); roots.push(d); return d; };
test.after(() => { for (const d of roots) cleanupFixtureTree(d); });

test('buildFixtureTree creates the notable entries', { skip: SKIP_REASON }, () => {
  const root = mkRoot();
  const { paths } = buildFixtureTree(root);
  assert.equal(fs.lstatSync(paths.symlink).isSymbolicLink(), true);
  assert.equal(fs.readlinkSync(paths.symlink), 'big.dat');
  const a = fs.lstatSync(paths.hardlinkA); const b = fs.lstatSync(paths.hardlinkB);
  assert.equal(a.nlink, 2);
  assert.equal(a.ino, b.ino);
  assert.equal(fs.lstatSync(paths.locked).mode & 0o777, 0);
  assert.throws(() => fs.readdirSync(paths.locked), { code: 'EACCES' });
  assert.deepEqual(fs.readdirSync(root).sort(), ['alpha', 'empty', 'omega', 'top.txt']);
  const sz = (p) => fs.statSync(p).size;
  assert.equal(sz(paths.topFile), 5000);
  assert.equal(sz(paths.bigFile), 16385);
  assert.equal(sz(paths.midFile), 4097);
  assert.equal(sz(paths.deepFile), 1);
  assert.equal(sz(paths.leafFile), 8193);
  assert.equal(sz(paths.hardlinkA), 8193);
  assert.equal(sz(paths.hardlinkB), 8193);
});

test('buildFixtureTree refuses a non-empty directory', { skip: SKIP_REASON }, () => {
  const root = mkRoot();
  fs.writeFileSync(path.join(root, 'f'), 'x');
  assert.throws(() => buildFixtureTree(root), /empty directory/);
});

test('cleanupFixtureTree removes a fixture containing an unreadable directory', { skip: SKIP_REASON }, () => {
  const root = mkRoot();
  buildFixtureTree(root);
  cleanupFixtureTree(root);
  assert.equal(fs.existsSync(root), false);
  const second = mkRoot();
  buildFixtureTree(second);
  assert.throws(() => fs.rmSync(second, { recursive: true }));
  cleanupFixtureTree(second);
  assert.equal(fs.existsSync(second), false);
});
