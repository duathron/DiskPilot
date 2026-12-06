#!/usr/bin/env node
'use strict';
// Fake "app" for ci/smoke.js (no Electron). Run it as the binary; smoke.js passes
// --remote-debugging-port=<n>. FAKE_CDP_MODE picks the defect:
//   ws-stall    lists one page target, accepts the WebSocket upgrade request, never answers it
//               -> smoke: cdp-timeout (the connect deadline)
//   eval-stall  completes the WebSocket handshake, never answers a CDP command
//               -> smoke: cdp-timeout (the evaluate deadline)
//   scan-stall  answers the page evaluation (title DiskPilot, dt.scan is a function) like a healthy
//               page and never answers the scan evaluation -> smoke: scan-timeout
// Extra arguments are ignored (the signal test passes a unique marker as the last one).
const http = require('http');
const crypto = require('crypto');

const arg = process.argv.find((a) => a.startsWith('--remote-debugging-port='));
const port = Number(arg && arg.split('=')[1]);
const mode = process.env.FAKE_CDP_MODE || 'ws-stall';

const server = http.createServer((req, res) => {
  if (req.url === '/json/list') {
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify([{
      type: 'page', url: 'http://fake.invalid/', title: 'DiskPilot',
      webSocketDebuggerUrl: `ws://127.0.0.1:${port}/devtools/page/fake`,
    }]));
  } else {
    res.statusCode = 404;
    res.end();
  }
});

server.on('upgrade', (req, socket) => {
  if (mode === 'ws-stall') return; // hold the socket open, say nothing
  const accept = crypto.createHash('sha1')
    .update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n'
    + `Sec-WebSocket-Accept: ${accept}\r\n\r\n`);
  socket.on('error', () => {});
  if (mode !== 'scan-stall') return; // eval-stall: read and ignore every command
  let buf = Buffer.alloc(0);
  socket.on('data', (d) => {
    buf = Buffer.concat([buf, d]);
    for (;;) { // client frames are masked; commands are small
      if (buf.length < 2) return;
      let len = buf[1] & 0x7f;
      let off = 2;
      if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4; }
      if (buf.length < off + 4 + len) return;
      const mask = buf.subarray(off, off + 4);
      const payload = Buffer.from(buf.subarray(off + 4, off + 4 + len));
      buf = buf.subarray(off + 4 + len);
      for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i % 4];
      if (payload.length) {
        let msg;
        try { msg = JSON.parse(payload.toString('utf8')); } catch { continue; }
        const expr = String(msg.params && msg.params.expression);
        if (expr.includes('window.dt.scan(')) continue; // the scan call: never answered
        const value = JSON.stringify({ title: 'DiskPilot', scan: 'function' });
        const out = Buffer.from(JSON.stringify({ id: msg.id, result: { result: { type: 'string', value } } }));
        const head = out.length < 126 ? Buffer.from([0x81, out.length])
          : Buffer.from([0x81, 126, out.length >> 8, out.length & 0xff]);
        socket.write(Buffer.concat([head, out]));
      }
    }
  });
});

server.listen(port, '127.0.0.1');
