'use strict';
// Null-control Electron app for ci/smoke.js. NULL_APP_MODE picks the defect:
//   none        (default) no window                 -> smoke: no-page-target
//   title       window titled "Other"               -> smoke: title
//   no-dt       window titled "DiskPilot", no dt    -> smoke: no-dt-scan
//   scan-error  window titled "DiskPilot", dt.scan returns { ok: false } -> smoke: scan-error
const path = require('path');
const { app, BrowserWindow } = require('electron');

const mode = process.env.NULL_APP_MODE || 'none';

app.whenReady().then(async () => {
  if (mode === 'none') return; // intentionally no BrowserWindow
  const webPreferences = { contextIsolation: true, sandbox: true, nodeIntegration: false };
  if (mode === 'scan-error') webPreferences.preload = path.join(__dirname, 'preload.js');
  const win = new BrowserWindow({ show: false, webPreferences });
  await win.loadFile(path.join(__dirname, 'index.html')); // HTML title: DiskPilot
  if (mode === 'title') await win.webContents.executeJavaScript('document.title = "Other"');
});

// Stay alive without windows; the smoke harness kills the process group.
app.on('window-all-closed', () => {});
