#!/usr/bin/env node
'use strict';
// Fake "app" for ci/smoke.js (no Electron). Run it as the binary; smoke.js passes
// --remote-debugging-port=<n>. FAKE_CDP_MODE picks the defect:
//   ws-stall    lists one page target, accepts the WebSocket upgrade request, never answers it
//               -> smoke: cdp-timeout (the connect deadline)
//   eval-stall  completes the WebSocket handshake, never answers a CDP command
//               -> smoke: cdp-timeout (the evaluate deadline)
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
  // eval-stall: read and ignore every command
});

server.listen(port, '127.0.0.1');
