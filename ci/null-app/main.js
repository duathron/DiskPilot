'use strict';
// Electron app that opens no window. Null control for ci/smoke.js: the smoke
// test must fail with reason=no-page-target against this app.
const { app } = require('electron');

app.whenReady().then(() => {
  // Intentionally no BrowserWindow.
});

// Stay alive without windows; the smoke harness kills the process group.
app.on('window-all-closed', () => {});
