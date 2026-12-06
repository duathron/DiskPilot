#!/usr/bin/env node
'use strict';
/*
 * Smoke test of a built DiskPilot app over the Chrome DevTools Protocol.
 *
 *   node ci/smoke.js <binary> [app-dir] [--expect-fail=<reason>]
 *
 * <app-dir> is passed to the binary as its app argument (for the plain
 * `electron` binary). Prints one line:
 *   SMOKE ok
 *   SMOKE fail reason=<no-page-target|app-exited|title|no-dt-scan|scan-error|scan-count|scan-timeout|
 *                      cdp-timeout|harness-error>
 * Exit 0 on ok. With --expect-fail=<reason> exit 0 only when the run failed
 * with exactly that reason.
 *
 * Only Node built-ins (http, net, crypto, child_process, fs, os, path). The
 * WebSocket client is written here because Node 20 has no global WebSocket.
 * Env: SMOKE_PAGE_TIMEOUT_MS (default 60000), SMOKE_SCAN_TIMEOUT_MS (30000),
 *      SMOKE_CDP_TIMEOUT_MS (10000; one WebSocket connect or one evaluate).
 */
const http = require('http');
const net = require('net');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const PAGE_TIMEOUT_MS = Number(process.env.SMOKE_PAGE_TIMEOUT_MS) || 60000;
const SCAN_TIMEOUT_MS = Number(process.env.SMOKE_SCAN_TIMEOUT_MS) || 30000;
const CDP_TIMEOUT_MS = Number(process.env.SMOKE_CDP_TIMEOUT_MS) || 10000;

class SmokeFail extends Error {
  constructor(reason, detail) {
    super(detail || reason);
    this.reason = reason;
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

function httpGetJson(port, urlPath) {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port, path: urlPath, timeout: 3000 }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c) => (body += c));
      res.on('end', () => {
        try { resolve(JSON.parse(body)); } catch (e) { reject(e); }
      });
    });
    req.on('timeout', () => req.destroy(new Error('http timeout')));
    req.on('error', reject);
  });
}

// Minimal WebSocket client: text frames only, client frames masked.
function wsConnect(wsUrl) {
  const u = new URL(wsUrl);
  return new Promise((resolve, reject) => {
    const key = crypto.randomBytes(16).toString('base64');
    const req = http.request({
      host: u.hostname,
      port: u.port,
      path: u.pathname + u.search,
      headers: {
        Connection: 'Upgrade',
        Upgrade: 'websocket',
        'Sec-WebSocket-Key': key,
        'Sec-WebSocket-Version': '13',
      },
    });
    req.on('error', reject);
    req.on('response', (res) => reject(new Error('websocket upgrade refused: ' + res.statusCode)));
    req.on('upgrade', (res, socket, head) => {
      const accept = crypto.createHash('sha1')
        .update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
      if (res.headers['sec-websocket-accept'] !== accept) {
        socket.destroy();
        return reject(new Error('bad websocket accept header'));
      }
      resolve(makeConn(socket, head));
    });
    req.end();
  });
}

function makeConn(socket, head) {
  let buf = head && head.length ? Buffer.from(head) : Buffer.alloc(0);
  let fragments = [];
  let nextId = 1;
  const pending = new Map();
  let closedErr = null;

  function failAll(err) {
    closedErr = closedErr || err;
    for (const p of pending.values()) p.reject(closedErr);
    pending.clear();
  }

  function onMessage(text) {
    let msg;
    try { msg = JSON.parse(text); } catch { return; }
    if (msg.id && pending.has(msg.id)) {
      const p = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) p.reject(new Error('cdp error: ' + msg.error.message));
      else p.resolve(msg.result);
    }
  }

  function parse() {
    for (;;) {
      if (buf.length < 2) return;
      const fin = (buf[0] & 0x80) !== 0;
      const opcode = buf[0] & 0x0f;
      let len = buf[1] & 0x7f;
      let off = 2;
      if (len === 126) {
        if (buf.length < 4) return;
        len = buf.readUInt16BE(2); off = 4;
      } else if (len === 127) {
        if (buf.length < 10) return;
        len = Number(buf.readBigUInt64BE(2)); off = 10;
      }
      // Server frames are unmasked.
      if (buf.length < off + len) return;
      const payload = buf.subarray(off, off + len);
      buf = buf.subarray(off + len);
      if (opcode === 0x8) { failAll(new Error('websocket closed by peer')); socket.end(); return; }
      if (opcode === 0x9) { socket.write(frame(0xA, payload)); continue; }
      if (opcode === 0xA) continue;
      if (opcode === 0x1 || opcode === 0x0) {
        fragments.push(payload);
        if (fin) {
          const text = Buffer.concat(fragments).toString('utf8');
          fragments = [];
          onMessage(text);
        }
      }
    }
  }

  function frame(opcode, payload) {
    const mask = crypto.randomBytes(4);
    let header;
    if (payload.length < 126) {
      header = Buffer.from([0x80 | opcode, 0x80 | payload.length]);
    } else if (payload.length < 65536) {
      header = Buffer.alloc(4);
      header[0] = 0x80 | opcode; header[1] = 0x80 | 126;
      header.writeUInt16BE(payload.length, 2);
    } else {
      header = Buffer.alloc(10);
      header[0] = 0x80 | opcode; header[1] = 0x80 | 127;
      header.writeBigUInt64BE(BigInt(payload.length), 2);
    }
    const masked = Buffer.from(payload);
    for (let i = 0; i < masked.length; i++) masked[i] ^= mask[i % 4];
    return Buffer.concat([header, mask, masked]);
  }

  socket.on('data', (d) => { buf = Buffer.concat([buf, d]); parse(); });
  socket.on('error', failAll);
  socket.on('close', () => failAll(new Error('websocket closed')));
  parse();

  return {
    send(method, params) {
      return new Promise((resolve, reject) => {
        if (closedErr) return reject(closedErr);
        const id = nextId++;
        pending.set(id, { resolve, reject });
        socket.write(frame(0x1, Buffer.from(JSON.stringify({ id, method, params: params || {} }))));
      });
    },
    close() { socket.destroy(); },
  };
}

function withDeadline(promise, ms, reason) {
  let t;
  const timer = new Promise((_, rej) => { t = setTimeout(() => rej(new SmokeFail(reason)), ms); });
  return Promise.race([promise, timer]).finally(() => clearTimeout(t));
}

async function evaluate(conn, expression, awaitPromise, ms = CDP_TIMEOUT_MS, reason = 'cdp-timeout') {
  const r = await withDeadline(conn.send('Runtime.evaluate', {
    expression, returnByValue: true, awaitPromise: !!awaitPromise,
  }), ms, reason);
  if (r.exceptionDetails) {
    throw new Error('page exception: ' + (r.exceptionDetails.text || 'unknown'));
  }
  return r.result.value;
}

// Node count the scan must report for the fixture: the root, every folder and every file.
function countFixtureNodes(dir) {
  let n = 1;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    n += e.isDirectory() ? countFixtureNodes(path.join(dir, e.name)) : 1;
  }
  return n;
}

function makeScanFixture(root) {
  const dir = path.join(root, 'scan-fixture');
  fs.mkdirSync(path.join(dir, 'a'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'b'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'a', 'one.txt'), 'one');
  fs.writeFileSync(path.join(dir, 'a', 'two.txt'), 'two two');
  fs.writeFileSync(path.join(dir, 'b', 'three.txt'), 'three three three');
  return dir;
}

async function run(binary, appDir) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dp-smoke-'));
  const userData = path.join(tmp, 'user-data');
  fs.mkdirSync(userData);
  const fixture = makeScanFixture(tmp);
  const expectedNodes = countFixtureNodes(fixture);
  const port = await freePort();

  const args = [`--remote-debugging-port=${port}`, `--user-data-dir=${userData}`];
  if (appDir) args.push(appDir);

  let exited = false;
  let spawnError = null;
  const child = spawn(binary, args, { detached: true, stdio: 'ignore' });
  child.on('exit', () => { exited = true; });
  child.on('error', (e) => { spawnError = e; });

  // The app runs in its own process group. Kill the whole group when smoke.js ends, also when
  // it is stopped by a signal (SIGKILL on smoke.js itself cannot be caught).
  const killGroup = () => { try { process.kill(-child.pid, 'SIGKILL'); } catch { /* already gone */ } };
  for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP']) {
    process.on(sig, () => { killGroup(); process.exit(128 + os.constants.signals[sig]); });
  }
  process.on('exit', killGroup);

  try {
    const deadline = Date.now() + PAGE_TIMEOUT_MS;
    let sawPage = false;
    let sawTitle = false;
    let sawCdpTimeout = false;
    let conn = null;
    while (Date.now() < deadline) {
      if (spawnError) throw spawnError;
      if (exited && !sawPage) break;
      let targets = [];
      try { targets = await httpGetJson(port, '/json/list'); } catch { /* not up yet */ }
      const pages = targets.filter((t) => t.type === 'page' && t.webSocketDebuggerUrl
        && !String(t.url).startsWith('devtools://'));
      if (pages.length) {
        sawPage = true;
        for (const page of pages) {
          let c = null;
          try {
            c = await withDeadline(wsConnect(page.webSocketDebuggerUrl), CDP_TIMEOUT_MS, 'cdp-timeout');
            const state = JSON.parse(await evaluate(
              c, 'JSON.stringify({ title: document.title, scan: typeof (window.dt && window.dt.scan) })'));
            if (state.title === 'DiskPilot') {
              sawTitle = true;
              if (state.scan === 'function') { conn = c; break; }
            }
          } catch (e) {
            if (e instanceof SmokeFail) sawCdpTimeout = true; // else: page still loading
          }
          if (!conn && c) c.close();
        }
        if (conn) break;
      }
      await sleep(500);
    }
    if (!conn) {
      if (!sawPage) throw new SmokeFail(exited ? 'app-exited' : 'no-page-target');
      if (!sawTitle && sawCdpTimeout) throw new SmokeFail('cdp-timeout');
      throw new SmokeFail(sawTitle ? 'no-dt-scan' : 'title');
    }

    try {
      const result = await evaluate(
        conn, `window.dt.scan(${JSON.stringify(fixture)})`, true, SCAN_TIMEOUT_MS, 'scan-timeout');
      if (!result || result.error || result.ok !== true) {
        throw new SmokeFail('scan-error', JSON.stringify(result));
      }
      if (result.nodeCount !== expectedNodes) {
        throw new SmokeFail('scan-count', `nodeCount ${result.nodeCount}, expected ${expectedNodes}`);
      }
    } catch (e) {
      if (e instanceof SmokeFail) throw e;
      throw new SmokeFail('scan-error', e.message);
    } finally {
      conn.close();
    }
  } finally {
    killGroup();
    // Temp folders are removed only on CI; locally they are left for the caller.
    if (process.env.CI) {
      try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* ignore */ }
    } else {
      process.stderr.write(`smoke scratch left at ${tmp}\n`);
    }
  }
}

async function main() {
  const argv = process.argv.slice(2);
  let expectFail = null;
  const positional = [];
  for (const a of argv) {
    if (a === '--expect-fail') {
      console.error('--expect-fail needs a reason: --expect-fail=<reason>');
      process.exit(2);
    } else if (a.startsWith('--expect-fail=')) {
      expectFail = a.slice('--expect-fail='.length);
      if (!expectFail) { console.error('--expect-fail needs a reason'); process.exit(2); }
    } else positional.push(a);
  }
  if (positional.length < 1 || positional.length > 2) {
    console.error('usage: node ci/smoke.js <binary> [app-dir] [--expect-fail=<reason>]');
    process.exit(2);
  }
  const [binary, appDir] = positional;

  let outcome;
  try {
    await run(binary, appDir);
    outcome = { ok: true };
  } catch (e) {
    if (e instanceof SmokeFail) {
      outcome = { ok: false, reason: e.reason, detail: e.message };
    } else {
      outcome = { ok: false, reason: 'harness-error', detail: e.message };
    }
  }

  if (outcome.ok) console.log('SMOKE ok');
  else console.log(`SMOKE fail reason=${outcome.reason}`);
  if (!outcome.ok && outcome.detail && outcome.detail !== outcome.reason) {
    console.error(`detail: ${outcome.detail}`);
  }

  if (expectFail) {
    process.exit(!outcome.ok && outcome.reason === expectFail ? 0 : 1);
  }
  process.exit(outcome.ok ? 0 : 1);
}

main();
