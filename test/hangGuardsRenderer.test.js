'use strict';
// A poll loop that lost its sleep never yields to the event loop, so every other test in a file that polls hangs
// with it and the runner loses that file's results. This file holds only the one bounded check: the fake snapshot ends
// the loop itself after 5 requests, so the missing sleep fails here by assertion.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const JS = pathToFileURL(path.join(__dirname, '..', 'src/renderer/js') + '/').href;
const STUBS = pathToFileURL(path.join(__dirname, 'stubs') + '/').href;
require('./registerEsmHooks.js');

globalThis.sessionStorage = { setItem() {}, getItem() {} };
globalThis.document = { getElementById: () => null };

test('progress: the poll loop sleeps before every request (bounded, fails by assertion when the sleep is gone)', async () => {
  const scan = await import(JS + 'scan.js');
  const S = (await import(STUBS + 'state.js')).S;
  S.scanning = true; S.scanId = 'P'; S.scanStart = Date.now(); S.stopping = false;
  let sleeps = 0;
  let calls = 0;
  const poll = scan.createPoll('P'); // the fakes stop it after 8 requests or sleeps, so a loop that ignores `done` ends here by assertion
  globalThis.window = { dt: { scanSnapshot: async (id, seq) => { calls++; if (calls > 8) poll.stop(); return calls >= 5 ? { seq, done: true } : { seq, items: 1, bytes: 1, currentPath: '/p', count: { state: 'running', items: 0 }, estimate: null, done: false }; } } };
  await scan.pollLoop(poll, { sleep: async () => { sleeps++; if (sleeps > 8) poll.stop(); } });
  assert.equal(calls, 5);
  assert.equal(sleeps, 5);
  S.scanning = false;
});
